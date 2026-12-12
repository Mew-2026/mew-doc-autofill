import { checkAccess } from "@/lib/auth";
import { fillPack } from "@/lib/fill";
import type { Screenshot } from "@/lib/images";
import { KINDS, PACKS, STREAMS, type FillData, type Kind, type Pack, type Stream } from "@/lib/fields";

export const runtime = "nodejs";

/**
 * POST application/json
 *   { stream, pack: "contract" | "consent", kinds?: [...], fields: {...}, tables?: {...},
 *     screenshots?: [{ name, type, data (base64) }] }   portal screenshots for the Transfer Letter
 * -> a .zip of the filled .docx files
 */
export async function POST(req: Request) {
  const denied = checkAccess(req);
  if (denied) return denied;

  let body: { stream?: string; pack?: string; kinds?: string[]; fields?: Record<string, unknown>; tables?: FillData["tables"]; screenshots?: Screenshot[] };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Send a JSON body." }, { status: 400 });
  }
  const { stream, pack } = body;
  if (!stream || !(stream in STREAMS)) return Response.json({ error: `stream must be one of ${Object.keys(STREAMS).join(", ")}` }, { status: 400 });
  if (!pack || !(pack in PACKS)) return Response.json({ error: `pack must be one of ${Object.keys(PACKS).join(", ")}` }, { status: 400 });
  const kinds = body.kinds?.filter((k): k is Kind => k in KINDS);

  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(body.fields ?? {})) if (v != null) fields[k] = String(v);

  try {
    const { buf, name } = fillPack(stream as Stream, pack as Pack, { fields, tables: body.tables ?? {} }, kinds?.length ? kinds : undefined, (body.screenshots ?? []).filter((s) => s && typeof s.data === "string").slice(0, 12));
    return new Response(new Uint8Array(buf), {
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${name.replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      },
    });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
