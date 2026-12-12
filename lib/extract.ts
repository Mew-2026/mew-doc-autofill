import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import PizZip from "pizzip";
import { z } from "zod";
import { FIELDS, STREAMS, TABLES, type FillData, type Row, type Stream, type TableName } from "./fields.ts";
import { applySheetMap, type SheetMap } from "./sheets.ts";
import { previewSheet, readXlsx, type Sheet } from "./xlsx.ts";

export const MODEL = "claude-opus-5-5";

const TABLE_NAMES = Object.keys(TABLES) as [TableName, ...TableName[]];

// Every field is a required string ("" when the documents don't say), as structured outputs need.
const fieldShape = Object.fromEntries(FIELDS.map((f) => [f.key, z.string()]));
const tableShape = Object.fromEntries(
  Object.entries(TABLES).map(([name, t]) => [
    name,
    z.array(z.object(Object.fromEntries(Object.keys(t.columns).map((c) => [c, z.string()])))),
  ]),
);
const Extraction = z.object({
  fields: z.object(fieldShape),
  tables: z.object(tableShape),
  sheet_maps: z.array(
    z.object({
      file: z.string(),
      sheet: z.string(),
      table: z.enum(TABLE_NAMES),
      first_data_row: z.number().int(),
      last_data_row: z.number().int(),
      columns: z.array(
        z.object({ column: z.string(), source: z.string(), fixed_value: z.string(), unit: z.enum(["as_is", "kg_to_tonnes"]) }),
      ),
    }),
  ),
  notes: z.array(z.string()),
});
export type ExtractionResult = FillData & { notes: string[]; sources: string[] };

export type UploadedFile = { name: string; type: string; data: Buffer };

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  txt: "text/plain",
  eml: "text/plain",
  md: "text/plain",
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  zip: "application/zip",
};
const ext = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";

/** Unpack .zip uploads (clients often send one zip per recycler) and fix up file types. */
export function expandFiles(files: UploadedFile[]): UploadedFile[] {
  const out: UploadedFile[] = [];
  for (const f of files) {
    if (ext(f.name) === "zip") {
      const zip = new PizZip(f.data);
      for (const entry of Object.values(zip.files)) {
        const base = entry.name.split("/").pop() ?? "";
        if (entry.dir || !base || base.startsWith(".") || entry.name.includes("__MACOSX")) continue;
        out.push(...expandFiles([{ name: entry.name, type: "", data: Buffer.from(entry.asUint8Array()) }]));
      }
    } else {
      out.push({ ...f, type: MIME[ext(f.name)] ?? f.type });
    }
  }
  return out;
}

function system(stream: Stream) {
  const fieldList = FIELDS.map((f) => `- ${f.key}: ${f.label}. ${f.hint}`).join("\n");
  const tableList = Object.entries(TABLES)
    .map(([name, t]) => `- ${name} (${t.label}): columns ${Object.entries(t.columns).map(([k, l]) => `${k} (${l})`).join(", ")}`)
    .join("\n");
  return `You read documents for MEW Consultants, an EPR (Extended Producer Responsibility) consultancy in India that buys EPR credits from CPCB-registered recyclers and has them transferred to producers. The team uploads a recycler's documents (GST certificate, SPCB Consent to Operate / authorization, CPCB EPR portal registration, purchase orders, emails, EPR portal screenshots and exports, purchase and sales registers) and you pull out the details needed to fill MEW's ${STREAMS[stream]} EPR credit transfer agreement, consent letter, undertaking and transfer letter.

Fields to fill:
${fieldList}

Tables to fill (one row per line item):
${tableList}

Rules:
- Copy values exactly as the documents state them. Leave a field as "" when no document states it; never guess or fill from general knowledge. A wrong value in a legal document is worse than a blank.
- recycler_* fields describe the recycler (the seller of credits), never MEW Consultants. producer_* fields describe the producer receiving the credits, never the recycler.
- recycler_name: the legal name from the GST certificate. For a proprietorship whose trade name differs, write "Trade Name (Proprietor: Legal Name)" and mention it in notes.
- signatory_name / signatory_designation: the person who signs for the recycler, e.g. the proprietor, partner or director named in the GST certificate or consent, or the authorised person on the EPR portal. If several people qualify, pick the one named in the EPR portal or consent and say so in notes.
- authorization_no / authorization_date / authorization_valid_till come from the SPCB consent / authorization (CTO, CCA or CC&A). cto_no is the CTO / CCA number (often the same document). If a later order extends the validity, use the extended date and say so in notes.
- registration_no / registration_date come from the CPCB EPR registration certificate. validity_years only if a document states it.
- capacity_mt: recycling capacity per annum. Prefer the CPCB registration ("annual consented recycling capacity ... MTA"); otherwise the consent. Convert other units only when the document gives what you need; otherwise leave "" and say so in notes.
- available_credits_mt: credits the recycler still has after this transfer, from a portal screenshot or export (values on the portal in KG divided by 1000). Explain which figure you used in notes.
- producer_name and quantity_mt for this transfer come from the purchase order, email, portal transfer list or a file name like "Recycler to Producer 250 MT". Portal transfer values are in KG: 250000 KG = 250 MT.
- Dates as DD-MM-YYYY. Quantities, capacity and validity as plain numbers without units (e.g. "1250.5", "5").
- contract_day is the day with suffix ("15th"); contract_month is the month name. letter_date, contract_day and contract_month only if a document says when the letters or contract are dated; otherwise "".
- Spreadsheets are shown as a preview (first and last rows, with row numbers and column letters), not in full. Never copy spreadsheet rows into tables yourself: describe each sheet that holds purchases, sales or EPR certificates in sheet_maps, and code will copy every row. For each map give the data rows (first_data_row is the first row after the header; last_data_row 0 means to the end) and, for every column of the target table, either source (a column letter) or fixed_value (one value for all rows, only when a document states it, e.g. the transaction date of a certificate transfer when the certificate sheet lacks it), else both "". Use unit "kg_to_tonnes" for certificate values in KG. Leave fy_of_sales empty when there is no FY column: code works it out from the date. Do not map a sheet that has nothing for these tables.
- Use tables only for line items in PDFs, images and text (e.g. a portal screenshot listing certificates), and only when no spreadsheet already covers that table.
- In notes, list briefly: values that conflict between documents (and which one you used), values you could not read clearly, required values that no document gives, and documents that look expired, name a different company or seem to have been issued for something else. Keep notes empty when there is nothing to flag.`;
}

/** Read the uploaded documents with Claude and return field values and table rows. */
export async function extractFields(
  stream: Stream,
  uploads: UploadedFile[],
  extraText = "",
  apiKey?: string,
): Promise<ExtractionResult> {
  const files = expandFiles(uploads);
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  const workbooks = new Map<string, Sheet[]>();
  for (const f of files) {
    const header = { type: "text" as const, text: `Document: ${f.name}` };
    if (f.type === "application/pdf") {
      content.push(header, { type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data.toString("base64") } });
    } else if (MIME[ext(f.name)]?.startsWith("image/")) {
      const media = MIME[ext(f.name)] as "image/png" | "image/jpeg" | "image/webp" | "image/gif";
      content.push(header, { type: "image", source: { type: "base64", media_type: media, data: f.data.toString("base64") } });
    } else if (ext(f.name) === "xlsx") {
      let sheets: Sheet[];
      try {
        sheets = readXlsx(f.data);
      } catch {
        throw new Error(`Could not open the spreadsheet ${f.name}. Save it again as .xlsx and retry.`);
      }
      workbooks.set(f.name, sheets);
      content.push({ type: "text", text: `Spreadsheet: ${f.name}\n${sheets.map((s) => previewSheet(s)).join("\n\n")}` });
    } else if (f.type.startsWith("text/")) {
      content.push(header, { type: "text", text: f.data.toString("utf8").slice(0, 200_000) });
    } else if (ext(f.name) === "xls") {
      throw new Error(`${f.name} is an old .xls file. Open it in Excel and save as .xlsx, then upload again.`);
    } else {
      throw new Error(`Unsupported file type: ${f.name}. Upload PDF, images (PNG/JPG/WEBP), Excel (.xlsx), text, or a .zip of these.`);
    }
  }
  if (extraText.trim()) content.push({ type: "text", text: `Notes or email text from the team:\n${extraText.trim()}` });
  content.push({ type: "text", text: "Extract the fields, tables and sheet maps from the documents above." });

  const client = new Anthropic(apiKey ? { apiKey } : {});
  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000, // spreadsheets are mapped, not retyped, so answers stay small
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: betaZodOutputFormat(Extraction) },
    system: system(stream),
    messages: [{ role: "user", content }],
  });

  if (response.stop_reason === "refusal") throw new Error("The model declined to read these documents.");
  if (response.stop_reason === "max_tokens") throw new Error("The documents produced too much output; upload fewer at a time.");
  const parsed = response.parsed_output;
  if (!parsed) throw new Error("Could not read a structured answer from the model.");

  // Rows from spreadsheets replace whatever the model typed for the same table.
  const tables = parsed.tables as Record<TableName, Row[]>;
  const fromSheets: Partial<Record<TableName, Row[]>> = {};
  const sources: string[] = [];
  for (const map of parsed.sheet_maps as SheetMap[]) {
    const sheet = workbooks.get(map.file)?.find((s) => s.name === map.sheet);
    if (!sheet) continue;
    const rows = applySheetMap(map, sheet);
    if (!rows.length) continue;
    (fromSheets[map.table] ??= []).push(...rows);
    sources.push(`${TABLES[map.table].label}: ${rows.length} rows from ${map.file.split("/").pop()} › ${map.sheet}`);
  }
  for (const [name, rows] of Object.entries(fromSheets)) tables[name as TableName] = rows;

  return { fields: parsed.fields, tables, notes: parsed.notes, sources };
}
