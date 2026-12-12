import { FIELDS, KINDS, PACKS, STREAMS, TABLES } from "@/lib/fields";

// Public description of the fields, so a CRM can map its own columns. Contains no client data.
export function GET() {
  return Response.json({ streams: STREAMS, packs: PACKS, kinds: KINDS, fields: FIELDS, tables: TABLES });
}
