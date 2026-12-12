# MEW Document Auto-fill

Fills MEW Consultants' recycler agreement formats automatically. The team (or the CRM) uploads a
recycler's documents, Claude reads the details out of them, someone checks the form, and the tool
returns the filled Word files.

Covers all 5 waste streams (Battery, E-Waste, Plastic, Tyre, Used Oil) and both document sets:

| Set | Documents |
|---|---|
| `contract` | EPR Credit Transfer Contract, Consent Letter (Annexure I), Undertaking (Annexure II), Transfer Letter (Annexure III) |
| `consent` (recycler won't sign the contract) | Detailed Consent Letter, Undertaking, Transfer Letter |

Fields with no value print as `__________` so they can still be filled by hand.

## Using it

Open the site, enter the team access key (first time only: add the Anthropic key under **AI settings**), pick the waste stream and document set, drop in the
documents, press **Read documents**, check the highlighted values, press **Generate**.

## Connecting the CRM

Every call needs the access key: `Authorization: Bearer <APP_ACCESS_KEY>`.

**1. Open the page pre-filled (simplest).** Link from a CRM record to:

```
https://<site>/?stream=battery&pack=contract&recycler_name=ABC%20Recyclers&recycler_gstin=19ABCDE1234F1Z5&producer_name=XYZ%20Ltd&quantity_mt=100
```

Any field key below can go in the link. The team then uploads documents, checks, and generates.

**2. Read documents from the CRM** — `POST /api/extract`, `multipart/form-data`:

| Part | Value |
|---|---|
| `stream` | `battery` \| `ewaste` \| `plastic` \| `tyre` \| `usedoil` |
| `files` | one or more PDF / PNG / JPG / WEBP / XLSX / TXT files, or a .zip of them (repeat the part); 4.5 MB per request in total |
| `notes` | optional text, e.g. a pasted email |

Returns `{ "fields": {...}, "tables": {...}, "notes": ["things to check"] }`. Empty string = not found.

**3. Generate the documents** — `POST /api/generate`, JSON:

```json
{
  "stream": "plastic",
  "pack": "contract",
  "kinds": ["consent-letter", "undertaking"],
  "fields": { "recycler_name": "ABC Recyclers", "quantity_mt": "100" },
  "tables": {
    "purchases": [{ "date_of_procurement": "01-11-2026", "procurement_type": "Post-consumer", "hsn_code": "3915", "quantity": "50", "invoice_number": "INV-12" }],
    "sales": [{ "fy_of_sales": "2026-27", "date_of_sales": "20-11-2026", "invoice_number": "S-4", "quantity": "45" }],
    "certificates": [{ "generated_by": "ABC Recyclers", "current_owner": "XYZ Ltd", "certificate_number": "...", "quantity_in_tonnes": "100", "date_of_transaction": "01-12-2026" }]
  }
}
```

`kinds` is optional (default: every document in the set). Returns a `.zip` of `.docx` files.

**Field list** — `GET /api/fields` (no key needed) returns every field key, label and table column.

| Key | Meaning |
|---|---|
| recycler_name, recycler_gstin, recycler_address | Recycler details (GST certificate) |
| signatory_name, signatory_designation, signatory_phone, signatory_email | Recycler's authorised signatory |
| authorization_no, unit_place, authorization_date, authorization_valid_till, cto_no | SPCB authorization / CTO |
| registration_no, registration_date, validity_years | CPCB EPR portal registration |
| capacity_mt, available_credits_mt | Capacity and current credit balance |
| producer_name, producer_address, quantity_mt | This transfer |
| letter_date, contract_day, contract_month | Dates printed on the documents |

## Setup (Vercel)

Environment variables:

- `ANTHROPIC_API_KEY` — from console.anthropic.com; used only by `/api/extract`. Optional: without it, each
  browser can save a key under **AI settings** in the app (kept in that browser), and API callers can send
  it per request in an `x-anthropic-key` header.
- `APP_ACCESS_KEY` — any long random string; share it with the team and the CRM.

Reading uses Claude Opus 5.5 with server-side fallback turned on, so a request the model declines
is retried on a fallback model instead of failing.

Spreadsheets are not retyped by the AI: it picks which columns hold the purchase, sales or certificate
data, and the app copies every row (Excel dates converted, KG certificate values turned into tonnes).

## Changing a format

The files in `templates/` are copies of the originals with each blank turned into a `{field}` tag.
To change wording, edit the original Word file and re-run:

```
python scripts/tag_templates.py "<folder with battery/, e waste/, plastic/, tyre/, used oil/>" templates
npm run test:fill
```

`tag_templates.py` accepts tracked changes, tags the blanks and lists any blank it could not map.
`test:fill` fills every template with sample data and fails if a tag or blank is left over.
You can also edit a template directly in Word: type `{recycler_name}` etc. where a value should go.

## Values the documents don't have

After "Read documents", a red box lists every value the chosen documents need that the AI could not find, with the documents each one goes into. Type them there and press **Save these values**: they go into the form, are kept in this browser (so a refresh loses nothing), and print in the Word files. Values that follow from others (PAN from GSTIN, producer address, letter date from transfer date) are filled first and never asked for. **Save draft** keeps the whole form; **Start over** clears it.

## Used-oil contract pack

The used-oil contract pack follows the team's own hand-filled set: Consent Letter, Contract, Undertaking,
Transfer Letter (with the portal transfer screenshots pasted into Annexure III), Indemnity, and, by entity type,
a Board Resolution (partnership/LLP or company) and an Authorisation Letter (partnership/LLP).
Letter dates are DD/MM/YYYY; table dates DD-MM-YYYY. Producer addresses MEW already knows live in `lib/producers.ts`.

