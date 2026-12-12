// Puts the portal screenshots into the Transfer Letter where the template says [[SCREENSHOTS]].
import type PizZip from "pizzip";

export type Screenshot = { name: string; type: string; data: string }; // data: base64

export const SCREENSHOT_MARKER = "[[SCREENSHOTS]]";
const EMU_PER_PX = 9525; // 96 dpi
const MAX_W = 5_943_600; // 6.5 in
const MAX_H = 7_772_400; // 8.5 in

/** Pixel size from a PNG or JPEG header. */
export function imageSize(buf: Buffer): { w: number; h: number } | null {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  return null;
}

function drawing(rid: string, id: number, name: string, cx: number, cy: number) {
  return (
    `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing>` +
    `<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Screenshot ${id}"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
    `</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
  );
}

/** Replace the marker paragraph with one picture per screenshot (or remove it when there are none). */
export function insertScreenshots(zip: PizZip, shots: Screenshot[]) {
  const docPath = "word/document.xml";
  let xml = zip.file(docPath)?.asText();
  if (!xml || !xml.includes(SCREENSHOT_MARKER)) return;
  const relsPath = "word/_rels/document.xml.rels";
  let rels = zip.file(relsPath)!.asText();
  let types = zip.file("[Content_Types].xml")!.asText();
  const pics: string[] = [];
  shots.forEach((s, i) => {
    const buf = Buffer.from(s.data, "base64");
    const size = imageSize(buf);
    const ext = buf[0] === 0x89 ? "png" : buf[0] === 0xff ? "jpeg" : "";
    if (!size || !ext) return;
    const file = `screenshot${i + 1}.${ext}`;
    const rid = `rIdShot${i + 1}`;
    zip.file(`word/media/${file}`, buf);
    rels = rels.replace(
      "</Relationships>",
      `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${file}"/></Relationships>`,
    );
    if (!new RegExp(`Extension="${ext}"`, "i").test(types)) {
      types = types.replace(/(<Types[^>]*>)/, `$1<Default Extension="${ext}" ContentType="image/${ext}"/>`);
    }
    let cx = size.w * EMU_PER_PX;
    let cy = size.h * EMU_PER_PX;
    const scale = Math.min(1, MAX_W / cx, MAX_H / cy);
    cx = Math.round(cx * scale);
    cy = Math.round(cy * scale);
    pics.push(drawing(rid, 5000 + i, file, cx, cy));
  });
  xml = xml.replace(/<w:p[ >](?:(?!<w:p[ >]).)*?\[\[SCREENSHOTS\]\].*?<\/w:p>/s, pics.join(""));
  zip.file(docPath, xml);
  zip.file(relsPath, rels);
  zip.file("[Content_Types].xml", types);
}
