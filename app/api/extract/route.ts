import Anthropic from "@anthropic-ai/sdk";
import { checkAccess } from "@/lib/auth";
import { extractFields, type UploadedFile } from "@/lib/extract";
import { STREAMS, type Stream } from "@/lib/fields";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * POST multipart/form-data
 *   stream: battery | ewaste | plastic | tyre | usedoil
 *   files:  one or more PDF / image / text files
 *   notes:  optional free text (e.g. a pasted email or PO details)
 * -> { fields, tables, notes }
 */
export async function POST(req: Request) {
  const denied = checkAccess(req);
  if (denied) return denied;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Send multipart/form-data. Total upload must be under 4.5 MB." }, { status: 400 });
  }
  const stream = String(form.get("stream") ?? "") as Stream;
  if (!(stream in STREAMS)) {
    return Response.json({ error: `stream must be one of ${Object.keys(STREAMS).join(", ")}` }, { status: 400 });
  }
  const files: UploadedFile[] = [];
  for (const v of form.getAll("files")) {
    if (typeof v === "string") continue;
    files.push({ name: v.name, type: v.type, data: Buffer.from(await v.arrayBuffer()) });
  }
  const notes = String(form.get("notes") ?? "");
  if (files.length === 0 && !notes.trim()) {
    return Response.json({ error: "Upload at least one document or add notes." }, { status: 400 });
  }

  try {
    return Response.json(await extractFields(stream, files, notes));
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      return Response.json({ error: "The Anthropic API key is missing or invalid (ANTHROPIC_API_KEY)." }, { status: 500 });
    } else if (err instanceof Anthropic.RateLimitError) {
      return Response.json({ error: "Too many requests to the AI right now; try again in a minute." }, { status: 429 });
    } else if (err instanceof Anthropic.BadRequestError) {
      return Response.json({ error: `The AI could not read these files: ${err.message}` }, { status: 400 });
    } else if (err instanceof Anthropic.APIError) {
      return Response.json({ error: `AI service error: ${err.message}` }, { status: 502 });
    }
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
