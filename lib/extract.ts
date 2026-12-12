import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import PizZip from "pizzip";
import { z } from "zod";
import type { Screenshot } from "./images.ts";
import { producerAddress } from "./producers.ts";
import { FIELDS, STREAMS, TABLES, type FillData, type Row, type Stream, type TableName } from "./fields.ts";
import { applySheetMap, type SheetMap } from "./sheets.ts";
import { previewSheet, readXlsx, type Sheet } from "./xlsx.ts";

export const MODEL = "claude-opus-5-5";

const TABLE_NAMES = Object.keys(TABLES) as [TableName, ...TableName[]];

// Kept small on purpose: one property per field or column makes the structured-output grammar too large
// for the API, so fields and table cells come back as key/value lists and code turns them into objects.
const Extraction = z.object({
  fields: z.array(z.object({ key: z.string(), value: z.string() })),
  table_rows: z.array(z.object({ table: z.enum(TABLE_NAMES), cells: z.array(z.object({ column: z.string(), value: z.string() })) })),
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
  annexure_screenshots: z.array(z.string()),
  notes: z.array(z.string()),
});
export type ExtractionResult = FillData & { notes: string[]; sources: string[]; screenshots: Screenshot[] };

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

Fields to fill (answer as a list of {key, value}; leave out fields no document states):
${fieldList}

Tables to fill (one row per line item; answer each row as table_rows: {table, cells: [{column, value}]}):
${tableList}

Rules:
- Copy values exactly as the documents state them. Leave a field as "" when no document states it; never guess or fill from general knowledge. A wrong value in a legal document is worse than a blank.
- recycler_* fields describe the recycler (the seller of credits), never MEW Consultants. producer_* fields describe the producer receiving the credits, never the recycler.
- recycler_name: the name the firm trades under, in the same capitals as the GST certificate: its trade name when it has one (a proprietorship usually does, e.g. KHEEZER INDUSTRIES), else its legal name. Never add the proprietor's name to it; that goes in proprietor_name.
- entity_type: from the GST certificate's constitution of business, written out: "Proprietorship Firm", "Partnership Firm", "Limited Liability Partnership" (for an LLP), "Private Limited Company", "Public Limited Company".
- proprietor_name: for a proprietorship, the proprietor named in the GST certificate, in Title Case. It may differ from the signatory when the proprietor has authorised someone else to sign.
- recycler_email: a company email for the recycler if a printed or typed document gives one (not a personal address of the signatory); else "". Never take it from handwriting: mention a handwritten email in notes instead.
- Write no notes about recycler_email, producer_address, recycler_pan or letter_date being missing: the app fills those from other values or its own list.
- signatory_name / signatory_designation: the person who signs for the recycler, written in Title Case (e.g. "Gaurav Agarwal", "Managing Partner") even when the document uses capitals. Prefer the authorised person on the EPR portal (name, designation, mobile, email; a designation like "Authorized Signatory" is kept as is); otherwise the proprietor, partner or director named in the GST certificate or consent. When that person is also listed in the GST certificate (as proprietor, partner or director), spell the name as the GST certificate does: the portal often spells it differently. If several people qualify, say so in notes.
- authorization_no / authorization_date / authorization_valid_till come from the SPCB consent / authorization (CTO, CCA or CC&A). cto_no is the CTO / CCA number (often the same document). If a later order extends the validity, use the extended date and say so in notes.
- recycler_address: the address of the recycling unit as the SPCB consent / authorization writes it (the team uses it as the registered address in the letters); only if no consent gives it, the principal place of business from the GST certificate.
- unit_place: the address of the unit exactly as the SPCB consent / authorization writes it (e.g. its "Address of the Unit"), not just the town.
- registration_no / registration_date come from the CPCB EPR registration certificate. validity_years: the registration's validity if a document states it; otherwise the EPR certificate validity stated in the registration certificate's terms (e.g. "two years from the end of the financial year" -> "2"), and say which in notes.
- capacity_mt: the used-oil recycling capacity per annum "as per our consent": take it from the SPCB consent / CC&A (the used oil quantity, in MT or TPA). If the consent gives it in KL, convert at 0.9 MT per KL (e.g. 8640 KL = 7776 MT) and say so in notes. If the consent gives none, use the CPCB registration ("annual consented recycling capacity ... MTA"). Note any difference between the two.
- available_credits_mt: EPR credits the recycler holds as on the letter date, before this transfer: total certificates generated minus certificates already transferred to anyone else. Portal screenshots are usually taken after the transfer, so add this transfer's quantity back (e.g. generated 900, remaining for denomination 400, all 500 denominated now transferred including this 300 -> 400 + 300 = 700). Portal values in KG are divided by 1000. Show the working in notes.
- producer_name and quantity_mt for this transfer come from the purchase order, email, portal transfer list or a file name like "Recycler to Producer 250 MT". Portal transfer values are in KG: 250000 KG = 250 MT.
- transfer_date: the date the credits were transferred on the portal (transaction date); if the transfer was made in several transactions on different dates, the earliest of them. letter_date: the date the documents say the letters are dated; if none says, use transfer_date (the team dates the letters on the transfer day).
- Dates in fields as DD/MM/YYYY (e.g. "04/12/2024"); dates in table rows as DD-MM-YYYY. Quantities, capacity and validity as plain numbers without units (e.g. "1250.5", "2").
- contract_day is the day with suffix ("15th"); contract_month is the month name. Only if a document says when the contract is dated; otherwise "".
- Spreadsheets are shown as a preview (first and last rows, with row numbers and column letters), not in full. Never copy spreadsheet rows into tables yourself: describe each sheet that holds purchases, sales or EPR certificates in sheet_maps, and code will copy every row. For each map give the data rows (first_data_row is the first row after the header; last_data_row 0 means to the end) and, for every column of the target table, either source (a column letter) or fixed_value (one value for all rows, only when a document states it, e.g. the transaction date of a certificate transfer when the certificate sheet lacks it), else both "". Use unit "kg_to_tonnes" for quantity_in_tonnes when the sheet has KG; map certificate_value to the same KG column with "as_is" (code fills either one from the other). Leave fy_of_sales empty when there is no FY column: code works it out from the date. Do not map a sheet that has nothing for these tables.
- purchases: material_type is the type of material bought (e.g. a "Type of Used Oil" column: "Mixed Used Oil"); quantity is in MT (use the MT column when both KL and MT are given).
- sales: for Used Oil, quantity is the EPR certificate quantity generated against each sale (a "Certificate Generated" column) when the sheet has one; otherwise the quantity sold.
- transactions: the portal's transfer transactions for this transfer (date, transaction ID, transfer to, total value in KG), from a transaction sheet or the "Transfer Transactions" screenshot.
- annexure_screenshots: the exact document names of the uploaded EPR portal screenshots that show this transfer (the transfer transactions list, then the transferred certificate lists in page order). They are pasted into the Transfer Letter's Annexure III. Leave out other screenshots (dashboard balances, authorised person, facility details).
- Use table_rows only for line items in PDFs, images and text (e.g. a portal screenshot listing certificates), and only when no spreadsheet already covers that table.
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
  const tables = {} as Record<TableName, Row[]>;
  for (const r of parsed.table_rows) {
    const allowed = TABLES[r.table].columns as Record<string, string>;
    const row: Row = {};
    for (const c of r.cells) if (c.column in allowed && c.value.trim()) row[c.column] = c.value.trim();
    if (Object.keys(row).length) (tables[r.table] ??= []).push(row);
  }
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

  // A purchase can't back an undertaking without its invoice: leave those rows out, as the team does.
  const notes = [...parsed.notes];
  const noInvoice = (tables.purchases ?? []).filter((r) => !r.invoice_number?.trim());
  if (noInvoice.length) {
    tables.purchases = tables.purchases.filter((r) => r.invoice_number?.trim());
    notes.push(`Left out ${noInvoice.length} purchase row(s) with no invoice number: ${noInvoice.map((r) => `${r.date_of_procurement || "?"} ${r.quantity || "?"} MT`).join("; ")}. Add them back below if their invoices are found.`);
  }

  const fields: Record<string, string> = Object.fromEntries(FIELDS.map((f) => [f.key, ""]));
  for (const { key, value } of parsed.fields) if (key in fields && value.trim() && !fields[key]) fields[key] = value.trim();
  if (!fields.producer_address && fields.producer_name) {
    fields.producer_address = producerAddress(fields.producer_name);
    if (fields.producer_address) {
      // the model may still say the address is missing; it isn't any more
      for (let i = notes.length - 1; i >= 0; i--) if (/producer.{0,20}address/i.test(notes[i]) && /not (given|found|stated|available)|missing/i.test(notes[i])) notes.splice(i, 1);
      notes.push("Producer address taken from the app's list of producers.");
    }
  }

  // Hand back the chosen screenshots so the browser can send them with the generate request.
  const screenshots: Screenshot[] = [];
  for (const want of parsed.annexure_screenshots) {
    const f = files.find((x) => x.name === want) ?? files.find((x) => x.name.split("/").pop() === want.split("/").pop());
    if (!f || !/^image\/(png|jpeg)$/.test(MIME[ext(f.name)] ?? "") || screenshots.some((s) => s.name === f.name)) continue;
    screenshots.push({ name: f.name, type: MIME[ext(f.name)], data: f.data.toString("base64") });
  }
  if (screenshots.length) sources.push(`Annexure III screenshots: ${screenshots.map((s) => s.name.split("/").pop()).join(", ")}`);

  return { fields, tables, notes, sources, screenshots };
}
