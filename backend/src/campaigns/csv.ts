import { parse } from "csv-parse/sync";
import { z } from "zod";
import { PROSPECT_FIELDS, type ImportReport, type ImportRow, type ProspectFields } from "./types.js";

export const MAX_CSV_BYTES = 256 * 1024;
export const MAX_CSV_ROWS = 500;

export class CsvInputError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = "CsvInputError"; }
}

const field = (maximum: number) => z.string().trim().max(maximum)
  .refine(value => !/[\u0000-\u001f\u007f]/.test(value), "Control characters and line breaks are not allowed");

const rowSchema = z.object({
  firstName: field(120).refine(value => value.length > 0, "First name is required"),
  lastName: field(120),
  email: z.string().trim().toLowerCase().email().max(254).refine(value => {
    const lower = value.toLowerCase();
    const domain = lower.split("@")[1] ?? "";
    return !lower.includes("replace_with_your_test_email") &&
      !lower.includes("your_connected_mailbox") &&
      !["example.com", "example.net", "example.org"].includes(domain);
  }, "Replace sample email addresses with addresses you control"),
  company: field(200),
  title: field(200),
});

interface ParsedRecord { record: Record<string, string>; info: { lines: number }; }
export interface ParsedCsv {
  candidates: Array<{ row: number; fields: ProspectFields }>;
  rejected: ImportRow[];
  totalRows: number;
}

export function parseProspectsCsv(csv: string): ParsedCsv {
  if (!csv.trim()) throw new CsvInputError("Choose a CSV file containing prospects");
  if (Buffer.byteLength(csv, "utf8") > MAX_CSV_BYTES) throw new CsvInputError("CSV files must be 256 KB or smaller", 413);

  let parsed: ParsedRecord[];
  try {
    parsed = parse(csv, {
      bom: true,
      columns: (headers: string[]) => {
        const cleaned = headers.map(value => value.trim());
        if (new Set(cleaned).size !== cleaned.length) throw new CsvInputError("CSV header names must be unique");
        const missing = PROSPECT_FIELDS.filter(name => !cleaned.includes(name));
        const extra = cleaned.filter(name => !(PROSPECT_FIELDS as readonly string[]).includes(name));
        if (missing.length || extra.length) {
          throw new CsvInputError("CSV headers must be: " + PROSPECT_FIELDS.join(","));
        }
        return cleaned;
      },
      skip_empty_lines: true,
      trim: true,
      info: true,
      max_record_size: 16384,
      to: MAX_CSV_ROWS + 1,
    }) as ParsedRecord[];
  } catch (error) {
    if (error instanceof CsvInputError) throw error;
    throw new CsvInputError("CSV format is invalid. Check quotes, commas and column counts.");
  }
  if (!parsed.length) throw new CsvInputError("The CSV contains no prospect rows");
  if (parsed.length > MAX_CSV_ROWS) throw new CsvInputError("Import up to 500 rows per CSV file");

  const candidates: ParsedCsv["candidates"] = [];
  const rejected: ImportRow[] = [];
  const seen = new Set<string>();
  for (const entry of parsed) {
    const result = rowSchema.safeParse(entry.record);
    if (!result.success) {
      rejected.push({
        row: entry.info.lines, email: entry.record.email,
        status: "invalid",
        message: result.error.issues.map(issue => issue.path.join(".") + ": " + issue.message).join("; "),
      });
    } else if (seen.has(result.data.email)) {
      rejected.push({ row: entry.info.lines, email: result.data.email, status: "duplicate", message: "Repeated address in this file" });
    } else {
      seen.add(result.data.email);
      candidates.push({ row: entry.info.lines, fields: result.data });
    }
  }
  return { candidates, rejected, totalRows: parsed.length };
}

export function importReport(parsed: ParsedCsv, inserted: Set<string>): ImportReport {
  const rows: ImportRow[] = [
    ...parsed.rejected,
    ...parsed.candidates.map(({ row, fields }): ImportRow => ({
      row, email: fields.email,
      status: inserted.has(fields.email) ? "imported" : "duplicate",
      message: inserted.has(fields.email) ? "Imported" : "Address already belongs to this campaign",
    })),
  ].sort((a, b) => a.row - b.row);
  return {
    totalRows: parsed.totalRows,
    importedCount: rows.filter(row => row.status === "imported").length,
    duplicateCount: rows.filter(row => row.status === "duplicate").length,
    invalidCount: rows.filter(row => row.status === "invalid").length,
    rows,
  };
}
