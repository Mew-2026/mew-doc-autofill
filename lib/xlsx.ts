// Minimal .xlsx reader: cell values as text, by sheet. Enough for portal exports and
// registers (no formulas evaluated: the cached value Excel saved is used).
import PizZip from "pizzip";

export type Sheet = {
  name: string;
  /** rows[r][c] = cell text; r and c are 0-based (row 1 / column A = 0). */
  rows: string[][];
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decode(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e] ?? m;
  });
}
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1])).join("");

export function colIndex(letters: string) {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}
export function colLetters(i: number) {
  let s = "";
  for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

export function readXlsx(data: Buffer): Sheet[] {
  const zip = new PizZip(data);
  const read = (p: string) => zip.file(p)?.asText() ?? "";
  const shared = [...read("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  const rels = new Map<string, string>();
  for (const m of read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id");
    const target = attr(m[0], "Target");
    if (id && target) rels.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`);
  }
  const sheets: Sheet[] = [];
  for (const m of read("xl/workbook.xml").matchAll(/<sheet\b[^>]*>/g)) {
    const name = decode(attr(m[0], "name") ?? "Sheet");
    const path = rels.get(attr(m[0], "r:id") ?? "");
    if (!path) continue;
    const rows: string[][] = [];
    for (const rm of read(path).matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const r = Number(attr(rm[1], "r")) - 1;
      const row: string[] = [];
      for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(cm[1], "r");
        const body = cm[2] ?? "";
        if (!ref) continue;
        const t = attr(cm[1], "t");
        const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let val = "";
        if (t === "s" && v !== undefined) val = shared[Number(v)] ?? "";
        else if (t === "inlineStr") val = texts(body);
        else if (v !== undefined) val = decode(v);
        val = val.trim();
        if (val) row[colIndex(ref.replace(/\d+/g, ""))] = val;
      }
      if (row.length && r >= 0) rows[r] = Array.from(row, (x) => x ?? "");
    }
    sheets.push({ name, rows: Array.from(rows, (x) => x ?? []) });
  }
  return sheets;
}

/** A short view of a sheet for the model: first rows, last rows, with row numbers and column letters. */
export function previewSheet(s: Sheet, head = 14, tail = 3) {
  const filled = s.rows.map((row, i) => ({ i, row })).filter((x) => x.row.some((c) => c));
  const pick = filled.length <= head + tail ? filled : [...filled.slice(0, head), null, ...filled.slice(-tail)];
  const lines = pick.map((x) =>
    x === null
      ? `  … ${filled.length - head - tail} more rows …`
      : `  Row ${x.i + 1}: ` +
        x.row
          .map((c, j) => (c ? `${colLetters(j)}=${JSON.stringify(c.length > 60 ? c.slice(0, 57) + "..." : c)}` : ""))
          .filter(Boolean)
          .join(" | "),
  );
  return `Sheet "${s.name}" (${filled.length} non-empty rows, last row ${filled.length ? filled[filled.length - 1].i + 1 : 0}):\n${lines.join("\n")}`;
}
