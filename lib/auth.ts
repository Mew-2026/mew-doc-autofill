import { timingSafeEqual } from "node:crypto";

/**
 * Every API call needs the shared access key (env APP_ACCESS_KEY), sent as
 * `Authorization: Bearer <key>` or `x-access-key: <key>`. Without the env var
 * set, everything is refused.
 */
export function checkAccess(req: Request): Response | null {
  const expected = process.env.APP_ACCESS_KEY;
  if (!expected) {
    return Response.json({ error: "Server is not configured: set APP_ACCESS_KEY." }, { status: 500 });
  }
  const header = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? req.headers.get("x-access-key") ?? "";
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return Response.json({ error: "Wrong or missing access key." }, { status: 401 });
  }
  return null;
}
