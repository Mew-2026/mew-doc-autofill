import fs from "node:fs";
import path from "node:path";
import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import { KINDS, STREAMS, TABLES, type FillData, type Kind, type Pack, type Stream, type TableName } from "./fields.ts";

const TEMPLATE_DIR = path.join(process.cwd(), "templates");
const BLANK = "__________";

type ManifestEntry = { stream: Stream; pack: Pack; kind: Kind; file: string; fields: string[] };

let manifest: ManifestEntry[] | null = null;
export function getManifest(): ManifestEntry[] {
  manifest ??= JSON.parse(fs.readFileSync(path.join(TEMPLATE_DIR, "manifest.json"), "utf8"));
  return manifest!;
}

export function templatesFor(stream: Stream, pack: Pack, kinds?: Kind[]): ManifestEntry[] {
  return getManifest().filter((m) => m.stream === stream && m.pack === pack && (!kinds || kinds.includes(m.kind)));
}

function tableRows(data: FillData, name: TableName) {
  const rows = (data.tables[name] ?? []).filter((r) => Object.values(r).some((v) => String(v ?? "").trim()));
  if (rows.length === 0) return [{ sno: "1" }]; // keep one empty row so the table still shows
  return rows.map((r, i) => ({ ...r, sno: String(i + 1) }));
}

/** Fill one template. Fields left empty stay as a visible blank line. */
export function fillTemplate(entry: ManifestEntry, data: FillData): Buffer {
  const zip = new PizZip(fs.readFileSync(path.join(TEMPLATE_DIR, entry.file)));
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
  return doc.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" }) as Buffer;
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
  return `${who} - ${KINDS[entry.kind]} (${STREAMS[entry.stream]}).docx`;
}

/** Fill every template of a stream+pack and return one zip. */
export function fillPack(stream: Stream, pack: Pack, data: FillData, kinds?: Kind[]) {
  const entries = templatesFor(stream, pack, kinds);
  if (entries.length === 0) throw new Error(`No templates for ${stream}/${pack}`);
  const out = new PizZip();
  for (const e of entries) out.file(outputName(e, data), fillTemplate(e, data));
  const buf = out.generate({ type: "nodebuffer", compression: "DEFLATE" }) as Buffer;
  const name = `${safe(data.fields.recycler_name || "Recycler")} - ${STREAMS[stream]} ${pack === "contract" ? "contract pack" : "consent pack"}.zip`;
  return { buf, name, files: entries.map((e) => outputName(e, data)) };
}
