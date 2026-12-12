// Turns spreadsheet rows into table rows, following a column map the model chose.
// Values are copied by code, not retyped by the model, so long registers stay exact.
import { TABLES, type Row, type TableName } from "./fields.ts";
import { colIndex, type Sheet } from "./xlsx.ts";

export type SheetMap = {
  file: string;
  sheet: string;
  table: TableName;
  first_data_row: number; // 1-based
  last_data_row: number; // 1-based, 0 = to the end
  columns: { column: string; source: string; fixed_value: string; unit: "as_is" | "kg_to_tonnes" }[];
};

const DATE_COLUMNS = new Set(["date_of_procurement", "date_of_sales", "date_of_transaction"]);

/** Excel stores dates as day counts from 1899-12-30. */
function excelDate(n: number) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
  return `${String(d.getUTCDate()).padStart(2, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${d.getUTCFullYear()}`;
}

/** 17.324999999999999 -> "17.325"; whole numbers and codes are left alone. */
function tidyNumber(s: string) {
  if (!/^-?\d+\.\d+(E-?\d+)?$/i.test(s)) return s;
  return String(Number(Number(s).toFixed(3)));
}

/** Indian financial year of a DD-MM-YYYY date: 15-01-2026 -> "2025-2026" (as the team writes it). */
export function financialYear(date: string) {
  const m = date.match(/^(\d{2})-(\d{2})-(\d{4})/);
  if (!m) return "";
  const y = Number(m[3]);
  const start = Number(m[2]) >= 4 ? y : y - 1;
  return `${start}-${start + 1}`;
}

function cellValue(raw: string, column: string, unit: string) {
  let v = raw.trim();
  if (!v || v === "-") return "";
  if (DATE_COLUMNS.has(column) && /^\d{5}(\.\d+)?$/.test(v)) return excelDate(Number(v));
  if (unit === "kg_to_tonnes" && /^-?[\d.]+$/.test(v)) return String(Number((Number(v) / 1000).toFixed(3)));
  return tidyNumber(v);
}

/** Certificates carry both the portal value in KG and the same in tonnes; fill whichever is missing. */
export function fillCertificateUnits(row: Row) {
  const n = (s?: string) => (s && /^-?[\d.]+$/.test(s) ? Number(s) : NaN);
  if (!row.certificate_value && !isNaN(n(row.quantity_in_tonnes))) row.certificate_value = String(Number((n(row.quantity_in_tonnes) * 1000).toFixed(3)));
  if (!row.quantity_in_tonnes && !isNaN(n(row.certificate_value))) row.quantity_in_tonnes = String(Number((n(row.certificate_value) / 1000).toFixed(3)));
}

export function applySheetMap(map: SheetMap, sheet: Sheet): Row[] {
  const allowed = new Set(Object.keys(TABLES[map.table].columns));
  const cols = map.columns.filter((c) => allowed.has(c.column));
  const sourced = cols.filter((c) => c.source.trim());
  if (!sourced.length) return [];
  const first = Math.max(1, map.first_data_row) - 1;
  const last = map.last_data_row > 0 ? map.last_data_row - 1 : sheet.rows.length - 1;
  const out: Row[] = [];
  for (let r = first; r <= last && r < sheet.rows.length; r++) {
    const cells = sheet.rows[r] ?? [];
    // Skip blank lines, wrapped overflow lines, totals and notes under the data.
    if (cells.some((c) => /^\s*(grand\s+)?total\b|^\s*note\b/i.test(c ?? ""))) continue;
    const row: Row = {};
    for (const c of cols) {
      row[c.column] = c.source.trim()
        ? cellValue(cells[colIndex(c.source.trim().replace(/[^A-Za-z]/g, ""))] ?? "", c.column, c.unit)
        : c.fixed_value.trim();
    }
    if (!sourced.some((c) => row[c.column])) continue;
    if (map.table === "sales" && !row.fy_of_sales && row.date_of_sales) row.fy_of_sales = financialYear(row.date_of_sales);
    if (map.table === "certificates") fillCertificateUnits(row);
    out.push(row);
  }
  return out;
}
