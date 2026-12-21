/**
 * Centralized Google Sheets Cell Serialization & Formula-Injection Protection.
 *
 * Security Model:
 * 1. All Google Sheets writes use `valueInputOption: "RAW"`, preventing Google Sheets
 *    from evaluating formulas during API writes.
 * 2. As defense-in-depth (protecting against accidental re-evaluation if an admin
 *    opens/copies cells in Google Sheets or exports to Excel), any user-controlled
 *    string starting with formula triggers (`=`, `+`, `-`, `@`) or leading control/
 *    whitespace characters preceding a trigger (`\t`, `\r`, `\n`, leading spaces) is
 *    prefixed with a sentinel apostrophe (`'`).
 * 3. Legitimate values that already begin with `'` are escaped as `''` so
 *    deserialization (`unescapeSpreadsheetCell`) restores the exact original string
 *    losslessly without corrupting valid user input.
 *
 * Note: This protects Google Sheets cells. If CSV export is added post-MVP,
 * CSV-specific quoting/escaping must be applied separately at the CSV boundary.
 */

const FORMULA_TRIGGER_REGEX = /^[\s\t\r\n]*[=+\-@]|^[\t\r\n]/;

export function escapeSpreadsheetCell(value: string): string {
  if (value.length === 0) return "";
  if (value.startsWith("'")) {
    return `'${value}`;
  }
  if (FORMULA_TRIGGER_REGEX.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function unescapeSpreadsheetCell(raw: string | undefined | null): string {
  if (raw === undefined || raw === null || raw === "") return "";
  if (raw.startsWith("''")) {
    return raw.slice(1);
  }
  if (raw.startsWith("'") && FORMULA_TRIGGER_REGEX.test(raw.slice(1))) {
    return raw.slice(1);
  }
  return raw;
}

export function serializeBoolean(value: boolean): string {
  return value ? "TRUE" : "FALSE";
}

export function deserializeBoolean(raw: string | undefined): boolean {
  return (raw ?? "").trim().toUpperCase() === "TRUE";
}

export function serializeNullableInt(value: number | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`Expected safe integer for spreadsheet cell, received: ${value}`);
  }
  return String(value);
}

export function deserializeNullableInt(raw: string | undefined): number | null {
  const trimmed = (raw ?? "").trim();
  if (trimmed === "") return null;
  if (!/^-?\d+$/.test(trimmed)) {
    throw new RangeError(`Malformed integer cell value: "${trimmed}"`);
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    throw new RangeError(`Unsafe integer cell value: "${trimmed}"`);
  }
  return parsed;
}
