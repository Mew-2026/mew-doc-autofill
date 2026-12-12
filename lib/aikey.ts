// Which Anthropic API key a request uses: one saved in the app's Settings (sent per request
// as x-anthropic-key), else the server's ANTHROPIC_API_KEY.
export const KEY_HEADER = "x-anthropic-key";

export function anthropicKey(req: Request): string | undefined {
  const fromUser = req.headers.get(KEY_HEADER)?.trim();
  return fromUser || process.env.ANTHROPIC_API_KEY?.trim() || undefined;
}

export const NO_KEY_MESSAGE =
  "No Anthropic API key yet. Open AI settings (top right), paste the key and save it, or ask your developer to set ANTHROPIC_API_KEY on the server.";
