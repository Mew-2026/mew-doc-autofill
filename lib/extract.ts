import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { FIELDS, STREAMS, TABLES, type FillData, type Stream } from "./fields";

const MODEL = "claude-opus-5-5";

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
  notes: z.array(z.string()),
});
export type ExtractionResult = FillData & { notes: string[] };

export type UploadedFile = { name: string; type: string; data: Buffer };

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function system(stream: Stream) {
  const fieldList = FIELDS.map((f) => `- ${f.key}: ${f.label}. ${f.hint}`).join("\n");
  const tableList = Object.entries(TABLES)
    .map(([name, t]) => `- ${name} (${t.label}): columns ${Object.keys(t.columns).join(", ")}`)
    .join("\n");
  return `You read documents for MEW Consultants, an EPR (Extended Producer Responsibility) consultancy in India that buys EPR credits from CPCB-registered recyclers and has them transferred to producers. The team uploads a recycler's documents (GST certificate, SPCB Consent to Operate / authorization, CPCB EPR portal registration, purchase orders, emails, EPR portal screenshots, invoices) and you pull out the details needed to fill MEW's ${STREAMS[stream]} EPR credit transfer agreement, consent letter, undertaking and transfer letter.

Fields to fill:
${fieldList}

Tables to fill (one row per line item found):
${tableList}

Rules:
- Copy values exactly as the documents state them. Leave a field as "" when no document states it; never guess or fill from general knowledge. A wrong value in a legal document is worse than a blank.
- recycler_* fields describe the recycler (the seller of credits), never MEW Consultants. producer_* fields describe the producer receiving the credits, never the recycler.
- Dates as DD-MM-YYYY. Quantities, capacity and validity as plain numbers without units (e.g. "1250.5", "5").
- capacity_mt is the recycling capacity per annum from the consent/authorization. If it is given in another unit (e.g. KL for used oil, or per month), convert to MT per annum only when the document gives what you need; otherwise leave it "" and say so in notes.
- contract_day is the day with suffix ("15th"); contract_month is the month name. Fill these only if a document says when the contract is to be signed.
- certificates rows come from EPR portal transfer screenshots or certificate lists; purchases and sales rows from the recycler's purchase and sales invoices or registers.
- In notes, list briefly: values that conflict between documents (and which one you used), values you could not read clearly, and documents that look expired (authorization or registration past its validity) or belong to a different company. Keep notes empty when there is nothing to flag.`;
}

/** Read the uploaded documents with Claude and return field values. */
export async function extractFields(stream: Stream, files: UploadedFile[], extraText = ""): Promise<ExtractionResult> {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const f of files) {
    content.push({ type: "text", text: `Document: ${f.name}` });
    if (f.type === "application/pdf") {
      content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data.toString("base64") } });
    } else if (IMAGE_TYPES.has(f.type)) {
      content.push({
        type: "image",
        source: { type: "base64", media_type: f.type as "image/png" | "image/jpeg" | "image/webp" | "image/gif", data: f.data.toString("base64") },
      });
    } else if (f.type.startsWith("text/") || /\.(txt|eml|csv|md)$/i.test(f.name)) {
      content.push({ type: "text", text: f.data.toString("utf8") });
    } else {
      throw new Error(`Unsupported file type for ${f.name} (${f.type || "unknown"}). Upload PDF, PNG, JPG, WEBP or text.`);
    }
  }
  if (extraText.trim()) content.push({ type: "text", text: `Notes or email text from the team:\n${extraText.trim()}` });
  content.push({ type: "text", text: "Extract the fields and tables from the documents above." });

  const client = new Anthropic();
  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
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
  return parsed as ExtractionResult;
}
