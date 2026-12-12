import Anthropic from "@anthropic-ai/sdk";
import { anthropicKey, KEY_HEADER } from "@/lib/aikey";
import { checkAccess } from "@/lib/auth";
import { MODEL } from "@/lib/extract";

export const runtime = "nodejs";

/** GET: is a key set on the server? (for the Settings panel) */
export async function GET(req: Request) {
  const denied = checkAccess(req);
  if (denied) return denied;
  return Response.json({ serverKey: Boolean(process.env.ANTHROPIC_API_KEY?.trim()), model: MODEL });
}

/** POST: check that the key in x-anthropic-key (or the server's) works, without spending tokens. */
export async function POST(req: Request) {
  const denied = checkAccess(req);
  if (denied) return denied;
  const apiKey = anthropicKey(req);
  if (!apiKey) return Response.json({ ok: false, error: "No key to test." }, { status: 400 });
  try {
    await new Anthropic({ apiKey }).models.retrieve(MODEL);
    return Response.json({ ok: true, using: req.headers.get(KEY_HEADER)?.trim() ? "browser" : "server" });
  } catch (err) {
    const msg =
      err instanceof Anthropic.AuthenticationError
        ? "Anthropic refused this key. Copy it again from console.anthropic.com → API Keys."
        : err instanceof Anthropic.APIError
          ? `Anthropic answered: ${err.message}`
          : "Could not reach Anthropic.";
    return Response.json({ ok: false, error: msg }, { status: 400 });
  }
}
