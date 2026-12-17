import fs from "node:fs";
import path from "node:path";
import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import { KINDS, STREAMS, TABLES, entityKind, type FillData, type Kind, type Pack, type Stream, type TableName } from "./fields.ts";
import { insertScreenshots, type Screenshot } from "./images.ts";
import { fieldDefaults } from "./defaults.ts";
import { fillCertificateUnits } from "./sheets.ts";

const TEMPLATE_DIR = path.join(process.cwd(), "templates");
const BLANK = "__________";

type ManifestEntry = { stream: Stream; pack: Pack; kind: Kind; file: string; fields: string[]; entity?: "partnership" | "company" | "proprietorship" };

let manifest: ManifestEntry[] | null = null;
export function getManifest(): ManifestEntry[] {
  manifest ??= JSON.parse(fs.readFileSync(path.join(TEMPLATE_DIR, "manifest.json"), "utf8"));
  return manifest!;
}

/** Templates for a stream and pack. Entity-specific ones (board resolution, authorisation letter) only
 * when the recycler is that kind of entity; pass entity undefined to get every variant. */
export function templatesFor(stream: Stream, pack: Pack, kinds?: Kind[], entity?: string): ManifestEntry[] {
  const order = Object.keys(KINDS);
  return getManifest()
    .filter((m) => m.stream === stream && m.pack === pack && (!kinds || kinds.includes(m.kind)))
    .filter((m) => entity === undefined || !m.entity || m.entity === entityKind(entity))
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

/** Values the documents rarely state but that follow from others. */
export function withDefaults(data: FillData): FillData {
  const f = fieldDefaults(data.fields, data.tables);
  const tables = { ...data.tables, certificates: data.tables.certificates?.map((r) => { const c = { ...r }; fillCertificateUnits(c); return c; }) };
  return { ...data, fields: f, tables };
}

function tableRows(data: FillData, name: TableName) {
  const rows = (data.tables[name] ?? []).filter((r) => Object.values(r).some((v) => String(v ?? "").trim()));
  if (rows.length === 0) return [{ sno: "1" }]; // keep one empty row so the table still shows
  return rows.map((r, i) => ({ ...r, sno: String(i + 1) }));
}

/** Fill one template. Fields left empty stay as a visible blank line. */
export function fillTemplate(entry: ManifestEntry, data: FillData, screenshots: Screenshot[] = []): Buffer {
  const zip = new PizZip(fs.readFileSync(path.join(TEMPLATE_DIR, entry.file)));
  dropEmptyTables(zip, data);
  dropEmptyColumns(zip, data);
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    // empty table cells stay empty; any other missing field prints a blank line to fill by hand
    nullGetter: (part) => (part.module || insideTable(part) ? "" : BLANK),
  });
  const ctx: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data.fields)) {
    const s = String(v ?? "").trim();
    if (s) ctx[k] = s;
  }
  for (const name of Object.keys(TABLES) as TableName[]) ctx[name] = tableRows(data, name);
  doc.render(ctx);
  insertScreenshots(doc.getZip(), screenshots);
  return doc.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" }) as Buffer;
}

/**
 * Where a document has two tables for the same purpose (the Transfer Letter's transactions and
 * certificates) and only one has rows, leave the empty one out rather than print a blank row.
 */
function dropEmptyTables(zip: PizZip, data: FillData) {
  const file = zip.file("word/document.xml");
  if (!file) return;
  let xml = file.asText();
  const names = (Object.keys(TABLES) as TableName[]).filter((n) => xml.replace(/<[^>]+>/g, "").includes(`{#${n}}`));
  const filled = names.filter((n) => tableRows(data, n).some((r) => Object.keys(r).some((k) => k !== "sno")));
  if (names.length < 2 || filled.length === 0) return;
  for (const n of names) {
    if (filled.includes(n)) continue;
    // find the innermost table whose text holds this loop, by matching <w:tbl> depth
    const spans: [number, number][] = [];
    const stack: number[] = [];
    for (const m of xml.matchAll(/<w:tbl>|<\/w:tbl>/g)) {
      if (m[0] === "<w:tbl>") stack.push(m.index!);
      else { const start = stack.pop()!; spans.push([start, m.index! + m[0].length]); }
    }
    const hit = spans
      .filter(([a, b]) => xml.slice(a, b).replace(/<[^>]+>/g, "").includes(`{#${n}}`))
      .sort((x, y) => x[1] - x[0] - (y[1] - y[0]))[0];
    if (hit) xml = xml.slice(0, hit[0]) + xml.slice(hit[1]);
  }
  zip.file("word/document.xml", xml);
}

/** Remove a table column that no row fills (e.g. HSN code when the client's register has none). */
function dropEmptyColumns(zip: PizZip, data: FillData) {
  const file = zip.file("word/document.xml");
  if (!file) return;
  let xml = file.asText();
  const text = (x: string) => x.replace(/<[^>]+>/g, "");
  const spans: [number, number][] = [];
  const stack: number[] = [];
  for (const m of xml.matchAll(/<w:tbl>|<\/w:tbl>/g)) {
    if (m[0] === "<w:tbl>") stack.push(m.index!);
    else { const start = stack.pop()!; spans.push([start, m.index! + m[0].length]); }
  }
  // innermost tables only, last first so earlier offsets stay valid
  const inner = spans.filter(([a, b]) => !spans.some(([c, d]) => c > a && d < b)).sort((x, y) => y[0] - x[0]);
  for (const [a, b] of inner) {
    const tbl = xml.slice(a, b);
    const name = (Object.keys(TABLES) as TableName[]).find((n) => text(tbl).includes(`{#${n}}`));
    if (!name) continue;
    const rows = tableRows(data, name);
    // tableRows gives one numbered empty row when there is no data: keep every column then
    if (!rows.some((r) => Object.keys(r).some((k) => k !== "sno"))) continue;
    const rowXml = tbl.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) ?? [];
    const cellsOf = (r: string) => r.match(/<w:tc>[\s\S]*?<\/w:tc>/g) ?? [];
    const loopRow = rowXml.find((r) => /\{[^{}]+\}/.test(text(r)) && cellsOf(r).length > 1);
    if (!loopRow || rowXml.some((r) => /gridSpan|vMerge/.test(r))) continue;
    const loopCells = cellsOf(loopRow);
    if (rowXml.some((r) => cellsOf(r).length !== loopCells.length)) continue;
    const drop = loopCells.map((c, i) => {
      if (/\{[#/]/.test(text(c))) return -1; // the cell holding the loop start or end stays
      const col = text(c).match(/\{(\w+)\}/)?.[1];
      return col && col !== "sno" && rows.every((r) => !String((r as Record<string, unknown>)[col] ?? "").trim()) ? i : -1;
    }).filter((i) => i >= 0);
    if (drop.length === 0 || drop.length >= loopCells.length - 1) continue;
    const grid = tbl.match(/<w:gridCol [^>]*\/>/g) ?? [];
    const width = (g: string) => Number(g.match(/w:w="(\d+)"/)?.[1] ?? 0);
    const freed = drop.reduce((sum, i) => sum + width(grid[i] ?? ""), 0);
    const share = Math.floor(freed / (loopCells.length - drop.length));
    const widen = (x: string) => x.replace(/(<w:tcW [^>]*w:w=")(\d+)(" [^>]*w:type="dxa")/, (_, p, w, q) => p + (Number(w) + share) + q);
    let out = tbl;
    for (const r of rowXml) {
      const kept = cellsOf(r).filter((_, i) => !drop.includes(i)).map(widen);
      out = out.replace(r, r.replace(/<w:tc>[\s\S]*<\/w:tc>/, kept.join("")));
    }
    if (grid.length === loopCells.length) {
      const g = tbl.match(/<w:tblGrid>[\s\S]*?<\/w:tblGrid>/)?.[0];
      if (g) out = out.replace(g, "<w:tblGrid>" + grid.filter((_, i) => !drop.includes(i)).map((x) => x.replace(/w:w="(\d+)"/, (_, w) => `w:w="${Number(w) + share}"`)).join("") + "</w:tblGrid>");
    }
    xml = xml.slice(0, a) + out + xml.slice(b);
  }
  zip.file("word/document.xml", xml);
}

const TABLE_COLS: Set<string> = new Set(
  Object.values(TABLES).flatMap((t) => Object.keys(t.columns)),
);
function insideTable(part: { value?: unknown }) {
  return typeof part.value === "string" && TABLE_COLS.has(part.value);
}

function safe(s: string) {
  return s.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

export function outputName(entry: ManifestEntry, data: FillData) {
  const who = safe(data.fields.recycler_name || "Recycler");
  const kind = KINDS[entry.kind].replace(/\s*\([^)]*only\)/, "");
  return `${who} - ${kind} (${STREAMS[entry.stream]}).docx`;
}

/** Fill every template of a stream+pack and return one zip. */
export function fillPack(stream: Stream, pack: Pack, input: FillData, kinds?: Kind[], screenshots: Screenshot[] = []) {
  const data = withDefaults(input);
  const entries = templatesFor(stream, pack, kinds, data.fields.entity_type ?? "");
  if (entries.length === 0) throw new Error(`No templates for ${stream}/${pack}`);
  const out = new PizZip();
  for (const e of entries) out.file(outputName(e, data), fillTemplate(e, data, screenshots));
  const buf = out.generate({ type: "nodebuffer", compression: "DEFLATE" }) as Buffer;
  const name = `${safe(data.fields.recycler_name || "Recycler")} - ${STREAMS[stream]} ${pack === "contract" ? "contract pack" : "consent pack"}.zip`;
  return { buf, name, files: entries.map((e) => outputName(e, data)) };
}
