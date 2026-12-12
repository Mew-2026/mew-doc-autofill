// Dev check: unpack client zips, preview their sheets, apply sample maps. No AI calls.
import { readFileSync } from "node:fs";
import { expandFiles } from "../lib/extract.ts";
import { applySheetMap, type SheetMap } from "../lib/sheets.ts";
import { previewSheet, readXlsx } from "../lib/xlsx.ts";

const [zipPath, mapsJson] = process.argv.slice(2);
const files = expandFiles([{ name: zipPath.split(/[\\/]/).pop()!, type: "", data: readFileSync(zipPath) }]);
for (const f of files) console.log(`${f.type.padEnd(20).slice(0, 20)} ${(f.data.length / 1024).toFixed(0).padStart(5)} KB  ${f.name}`);
const maps: SheetMap[] = mapsJson ? JSON.parse(readFileSync(mapsJson, "utf8")) : [];
for (const f of files.filter((x) => x.name.endsWith(".xlsx"))) {
  const sheets = readXlsx(f.data);
  if (!maps.length) sheets.forEach((s) => console.log(previewSheet(s)));
  for (const m of maps.filter((m) => f.name.endsWith(m.file))) {
    const rows = applySheetMap(m, sheets.find((s) => s.name === m.sheet)!);
    console.log(`\n${m.table}: ${rows.length} rows from ${m.sheet}`, rows.slice(0, 2), rows.slice(-1));
  }
}
