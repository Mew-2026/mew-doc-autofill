// Values the documents rarely state but that follow from others. Used by the form and by filling.
import type { FillData } from "./fields.ts";
import { producerAddress } from "./producers.ts";

export function fieldDefaults(fields: Record<string, string>, tables: FillData["tables"] = {}): Record<string, string> {
  const f = { ...fields };
  const gstin = (f.recycler_gstin ?? "").trim().toUpperCase();
  if (!f.recycler_pan?.trim() && /^\d{2}[A-Z]{5}\d{4}[A-Z]/.test(gstin)) f.recycler_pan = gstin.slice(2, 12);
  if (!f.producer_address?.trim() && f.producer_name) f.producer_address = producerAddress(f.producer_name);
  if (!f.recycler_email?.trim() && f.signatory_email) f.recycler_email = f.signatory_email;
  const date = tables.certificates?.find((r) => r.date_of_transaction)?.date_of_transaction ?? tables.transactions?.find((r) => r.date_of_transaction)?.date_of_transaction;
  if (!f.transfer_date?.trim() && date) f.transfer_date = date.replace(/-/g, "/");
  if (!f.letter_date?.trim() && f.transfer_date?.trim()) f.letter_date = f.transfer_date;
  return f;
}
