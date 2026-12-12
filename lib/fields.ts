// The fields MEW's agreement templates use. The tags in templates/*.docx
// ({recycler_name} etc.) are made by scripts/tag_templates.py and must match these keys.

export const STREAMS = {
  battery: "Battery",
  ewaste: "E-Waste",
  plastic: "Plastic",
  tyre: "Tyre",
  usedoil: "Used Oil",
} as const;
export type Stream = keyof typeof STREAMS;

export const PACKS = {
  contract: "Full contract pack (Contract + Annexure I, II, III)",
  consent: "No contract: detailed Consent Letter + Annexure II, III",
} as const;
export type Pack = keyof typeof PACKS;

export const KINDS = {
  contract: "EPR Credit Transfer Contract",
  "consent-letter": "Consent Letter",
  undertaking: "Undertaking",
  "transfer-letter": "Transfer Letter",
  indemnity: "Indemnity",
  "board-resolution": "Board Resolution (partnership / company only)",
  "authorisation-letter": "Authorisation Letter (partnership only)",
  declaration: "Declaration (proprietorship only)",
} as const;
export type Kind = keyof typeof KINDS;

// The extra documents come from the team's own used-oil pack; other streams don't have them yet.
const TEAM_PACK_KINDS: Kind[] = ["indemnity", "board-resolution", "authorisation-letter", "declaration"];
// Documents that only some kinds of recycler need.
export const ENTITY_KINDS: Partial<Record<Kind, ("partnership" | "company" | "proprietorship")[]>> = {
  "board-resolution": ["partnership", "company"],
  "authorisation-letter": ["partnership"],
  declaration: ["proprietorship"],
};

/** Documents on offer for a stream and pack; with an entity type, only those that entity needs. */
export function kindsFor(stream: Stream, pack: Pack, entityType = ""): Kind[] {
  const entity = entityKind(entityType);
  return (Object.keys(KINDS) as Kind[]).filter(
    (k) =>
      !(pack === "consent" && k === "contract") &&
      (!TEAM_PACK_KINDS.includes(k) || (stream === "usedoil" && (pack === "contract" || k === "indemnity"))) &&
      (!entity || !ENTITY_KINDS[k] || ENTITY_KINDS[k]!.includes(entity)),
  );
}

/** Which board resolution / authorisation letter applies: from the entity type. */
export function entityKind(entityType: string): "partnership" | "company" | "proprietorship" | "" {
  const t = entityType.toLowerCase();
  if (/propriet/.test(t)) return "proprietorship";
  if (/partnership|llp/.test(t)) return "partnership";
  if (/company|limited|ltd/.test(t)) return "company";
  return "";
}

export type FieldDef = { key: string; label: string; hint: string; group: string };

export const FIELDS: FieldDef[] = [
  // Recycler (GST certificate, letterhead, contact details)
  { key: "recycler_name", label: "Recycler name", hint: "Legal name of the recycler as on the GST certificate", group: "Recycler" },
  { key: "recycler_gstin", label: "Recycler GSTIN", hint: "15-character GSTIN", group: "Recycler" },
  { key: "recycler_address", label: "Recycler registered address", hint: "Unit address as on the SPCB consent (else the GST principal place)", group: "Recycler" },
  { key: "entity_type", label: "Type of entity", hint: "e.g. Proprietorship Firm, Partnership Firm, Limited Liability Partnership, Private Limited Company", group: "Recycler" },
  { key: "proprietor_name", label: "Proprietor name", hint: "Proprietorships only: the proprietor from the GST certificate, in Title Case", group: "Recycler" },
  { key: "recycler_pan", label: "Recycler PAN", hint: "Characters 3 to 12 of the GSTIN if no PAN card is given", group: "Recycler" },
  { key: "recycler_email", label: "Recycler company email", hint: "Company email for contract notices; the signatory's email if there is none", group: "Recycler" },
  { key: "signatory_name", label: "Authorised signatory name", hint: "Person signing for the recycler, in Title Case (e.g. Gaurav Agarwal)", group: "Recycler" },
  { key: "signatory_designation", label: "Signatory designation", hint: "In Title Case, e.g. Proprietor, Managing Partner, Director", group: "Recycler" },
  { key: "signatory_phone", label: "Signatory phone", hint: "Mobile number", group: "Recycler" },
  { key: "signatory_email", label: "Signatory email", hint: "Email address", group: "Recycler" },
  // Registration (CPCB registration, SPCB CTO / authorization)
  { key: "authorization_no", label: "SPCB/CPCB authorization number", hint: "Authorization number from the SPCB authorization / CTO", group: "Registration" },
  { key: "unit_place", label: "Recycling unit address", hint: "Address of the unit as written on the SPCB consent / authorization", group: "Registration" },
  { key: "authorization_date", label: "Authorization date", hint: "Date the authorization was issued (DD/MM/YYYY)", group: "Registration" },
  { key: "authorization_valid_till", label: "Authorization valid till", hint: "Expiry date of the authorization, extended if extended (DD/MM/YYYY)", group: "Registration" },
  { key: "cto_no", label: "Consent to Operate (CTO) number", hint: "CTO number from the SPCB consent", group: "Registration" },
  { key: "registration_no", label: "CPCB EPR portal registration number", hint: "Recycler registration number on the CPCB EPR portal", group: "Registration" },
  { key: "registration_date", label: "EPR registration date", hint: "Date of the CPCB EPR registration (DD/MM/YYYY)", group: "Registration" },
  { key: "validity_years", label: "Registration validity (years)", hint: "Number only, e.g. 2", group: "Registration" },
  { key: "capacity_mt", label: "Authorized recycling capacity (MT per annum)", hint: "Number only", group: "Registration" },
  { key: "available_credits_mt", label: "EPR credits available as on letter date (MT)", hint: "Number only: credits held before this transfer", group: "Registration" },
  // This transfer (purchase order, emails)
  { key: "producer_name", label: "Producer name", hint: "Producer / brand owner / importer receiving the credits", group: "This transfer" },
  { key: "producer_address", label: "Producer registered address", hint: "Used in the Undertaking", group: "This transfer" },
  { key: "quantity_mt", label: "Quantity to transfer (MT)", hint: "Number only", group: "This transfer" },
  { key: "transfer_date", label: "Transfer date", hint: "Date the credits were transferred on the portal (DD/MM/YYYY)", group: "This transfer" },
  { key: "letter_date", label: "Letter date", hint: "Date printed on the letters (DD/MM/YYYY), usually the transfer date", group: "This transfer" },
  { key: "contract_day", label: "Contract day", hint: "e.g. 15th", group: "This transfer" },
  { key: "contract_month", label: "Contract month", hint: "e.g. December", group: "This transfer" },
];

export const FIELD_KEYS = FIELDS.map((f) => f.key);

export const TABLES = {
  purchases: {
    label: "Scrap purchases (Undertaking)",
    columns: { date_of_procurement: "Date of procurement", procurement_type: "Procurement type", material_type: "Type of material (e.g. Mixed Used Oil)", hsn_code: "HSN code", quantity: "Quantity (MT)", invoice_number: "Invoice number" },
  },
  sales: {
    label: "Sales of recycled material (Undertaking)",
    columns: { fy_of_sales: "FY of sales", date_of_sales: "Date of sales", invoice_number: "Invoice number", quantity: "Quantity (MT)" },
  },
  certificates: {
    label: "EPR certificates transferred (Transfer Letter)",
    columns: { generated_by: "Generated by", current_owner: "Current owner", certificate_number: "Certificate number", certificate_value: "Certificate value (KG)", quantity_in_tonnes: "Quantity (tonnes)", date_of_transaction: "Date of transaction" },
  },
  transactions: {
    label: "Portal transfer transactions (Transfer Letter)",
    columns: { date_of_transaction: "Date", transaction_id: "Transaction ID", transfer_to: "Transfer to", value_kg: "Total value transferred (KG)" },
  },
} as const;
export type TableName = keyof typeof TABLES;

export type Row = Record<string, string>;
export type FillData = {
  fields: Record<string, string>;
  tables: Partial<Record<TableName, Row[]>>;
};
