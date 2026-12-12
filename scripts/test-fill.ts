// Fills every template with sample data and checks no tag or blank is left behind.
// Run: npm run test:fill   (writes test-output/<stream>-<pack>.zip)
import fs from "node:fs";
import path from "node:path";
import PizZip from "pizzip";
import { fillPack, getManifest } from "../lib/fill.ts";
import { FIELDS, type FillData, type Pack, type Stream } from "../lib/fields.ts";

const sample: FillData = {
  fields: Object.fromEntries(FIELDS.map((f) => [f.key, `<${f.key}>`])),
  tables: {
    purchases: [
      { date_of_procurement: "<p1 date>", procurement_type: "<p1 type>", material_type: "<p1 mat>", hsn_code: "<p1 hsn>", quantity: "<p1 qty>", invoice_number: "<p1 inv>" },
      { date_of_procurement: "<p2 date>", procurement_type: "<p2 type>", material_type: "<p2 mat>", hsn_code: "<p2 hsn>", quantity: "<p2 qty>", invoice_number: "<p2 inv>" },
    ],
    sales: [{ fy_of_sales: "<s1 fy>", date_of_sales: "<s1 date>", invoice_number: "<s1 inv>", quantity: "<s1 qty>" }],
    certificates: [
      { generated_by: "<c1 by>", current_owner: "<c1 owner>", certificate_number: "<c1 no>", certificate_value: "<c1 kg>", quantity_in_tonnes: "<c1 qty>", date_of_transaction: "<c1 date>" },
    ],
    transactions: [{ date_of_transaction: "<t1 date>", transaction_id: "<t1 id>", transfer_to: "<t1 to>", value_kg: "<t1 kg>" }],
  },
};
sample.fields.producer_address = "<addr line 1>\n<addr line 2>";

const outDir = path.join(process.cwd(), "test-output");
fs.mkdirSync(outDir, { recursive: true });

function docText(buf: Buffer) {
  const xml = new PizZip(buf).file("word/document.xml")!.asText();
  return xml.replace(/<w:tab\/>/g, " ").replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

let problems = 0;
const combos = [...new Set(getManifest().map((m) => `${m.stream}/${m.pack}`))];
for (const combo of combos) {
  const [stream, pack] = combo.split("/") as [Stream, Pack];
  // full data, once per entity type so every board resolution / authorisation letter is filled
  for (const entity of ["Limited Liability Partnership", "Private Limited Company", "Proprietorship"]) {
  const full = fillPack(stream, pack, { ...sample, fields: { ...sample.fields, entity_type: entity } });
  fs.writeFileSync(path.join(outDir, `${stream}-${pack}.zip`), full.buf);
  const zip = new PizZip(full.buf);
  for (const name of Object.keys(zip.files)) {
    const text = docText(zip.file(name)!.asNodeBuffer());
    const leftTags = text.match(/\{[#/]?[a-z_]+\}/g);
    // the board resolution and authorisation letter keep blanks the signatory fills by hand
    const leftBlanks = /Board Resolution|Authorisation Letter|Declaration/.test(name) ? null : text.match(/_{4,}|…{3,}|\.{6,}/g);
    if (text.includes("[[SCREENSHOTS]]")) { problems++; console.log(`✗ ${name}: screenshot marker left`); }
    if (leftTags || leftBlanks) {
      problems++;
      console.log(`✗ ${combo} ${name}: tags ${leftTags?.join(" ") ?? "-"} blanks ${leftBlanks?.length ?? 0}`);
    }
    if (name.includes("Transfer Letter") && !text.includes("<c1 no>")) { problems++; console.log(`✗ ${name}: certificate row missing`); }
    if (name.includes("Undertaking") && !(text.includes("<p2 inv>") && text.includes("<s1 fy>"))) { problems++; console.log(`✗ ${name}: table rows missing`); }
  }
  console.log(`✓ ${combo} (${entity}): ${full.files.length} documents`);
  }
  // no data: must still render, with blank lines
  const empty = fillPack(stream, pack, { fields: {}, tables: {} });
  const z2 = new PizZip(empty.buf);
  for (const name of Object.keys(z2.files)) {
    const text = docText(z2.file(name)!.asNodeBuffer());
    if (/\{[#/]?[a-z_]+\}/.test(text)) { problems++; console.log(`✗ empty ${combo} ${name}: tag left`); }
  }
}
console.log(problems ? `${problems} problem(s)` : "all templates fill cleanly");
process.exit(problems ? 1 : 0);
