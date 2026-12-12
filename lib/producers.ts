// Producers MEW transfers credits to, so their address need not be in every recycler's documents.
// Add a line per producer; the CRM can replace this list later.
export const PRODUCER_ADDRESSES: Record<string, string> = {
  "GS CALTEX INDIA PRIVATE LIMITED":
    "UNIT NO 1011-1012 A WING 10TH FLOOR KANAKIAWALL STREET ANDHERI KURLA ROAD ANDHERI EAST",
  "SAVITA OIL TECHNOLOGIES LIMITED": "66/67, Nariman Bhavan, Nariman Point, Mumbai",
};

const norm = (s: string) =>
  s.toUpperCase().replace(/\bPVT\b\.?/g, "PRIVATE").replace(/\bLTD\b\.?/g, "LIMITED").replace(/[^A-Z0-9]+/g, " ").trim();

export function producerAddress(name: string): string {
  const n = norm(name);
  if (!n) return "";
  for (const [k, v] of Object.entries(PRODUCER_ADDRESSES)) if (norm(k) === n) return v;
  return "";
}
