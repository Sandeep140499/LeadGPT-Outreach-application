import assert from "node:assert/strict";
import { test } from "node:test";
import { CsvInputError, MAX_CSV_BYTES, importReport, parseProspectsCsv } from "../src/campaigns/csv.js";
import { renderStep, templateErrors } from "../src/campaigns/templates.js";

const header = "firstName,lastName,email,company,title\n";

test("CSV parser accepts BOM, CRLF, quoted commas and empty optional values", () => {
  const value = parseProspectsCsv("\uFEFF" + header.replace("\n", "\r\n") +
    'Aisha,Khan,AISHA@controlled.dev,"Northwind, Labs",Founder\r\nRohan,,rohan@controlled.dev,,\r\n');
  assert.equal(value.candidates.length, 2);
  assert.equal(value.candidates[0]!.fields.company, "Northwind, Labs");
  assert.equal(value.candidates[0]!.fields.email, "aisha@controlled.dev");
  assert.equal(value.candidates[1]!.fields.lastName, "");
});

test("duplicates are case-insensitive while plus aliases remain distinct", () => {
  const value = parseProspectsCsv(header +
    "Aisha,Khan,aisha@controlled.dev,Northwind,Founder\n" +
    "Other,Name,AISHA@controlled.dev,Other,Founder\n" +
    "Aisha,Khan,aisha+two@controlled.dev,Northwind,Founder\n");
  assert.equal(value.candidates.length, 2);
  assert.equal(value.rejected[0]!.status, "duplicate");
});

test("placeholder and reserved example email addresses are rejected", () => {
  const value = parseProspectsCsv(header +
    "Aisha,Khan,REPLACE_WITH_YOUR_TEST_EMAIL_1@example.com,Northwind,Founder\n" +
    "Rohan,Mehta,rohan@example.org,Cloud,Founder\n");
  assert.equal(value.candidates.length, 0);
  assert.equal(value.rejected.length, 2);
});

test("missing or repeated headers and malformed quoting fail before import", () => {
  for (const input of [
    "firstName,email\nAisha,aisha@controlled.dev",
    "firstName,lastName,email,company,company\nAisha,Khan,aisha@controlled.dev,A,B",
    header + 'Aisha,Khan,aisha@controlled.dev,"unclosed,Founder',
  ]) assert.throws(() => parseProspectsCsv(input), CsvInputError);
});

test("CSV size and row count are bounded", () => {
  assert.throws(() => parseProspectsCsv("x".repeat(MAX_CSV_BYTES + 1)), (value: unknown) =>
    value instanceof CsvInputError && value.status === 413);
  const rows = Array.from({ length: 501 }, (_, index) =>
    "User,Test,user" + index + "@controlled.dev,Company,Role").join("\n");
  assert.throws(() => parseProspectsCsv(header + rows), /500 rows/);
});

test("invalid rows are reported while valid rows remain available for import", () => {
  const parsed = parseProspectsCsv(header +
    "Aisha,Khan,aisha@controlled.dev,Northwind,Founder\n" +
    ",Mehta,rohan@controlled.dev,Cloud,Founder\n");
  const report = importReport(parsed, new Set(["aisha@controlled.dev"]));
  assert.equal(report.totalRows, 2);
  assert.equal(report.importedCount, 1);
  assert.equal(report.invalidCount, 1);
});

test("newlines in fields cannot become injected subject headers", () => {
  const parsed = parseProspectsCsv(header +
    '"Aisha\nBcc: someone",Khan,aisha@controlled.dev,Northwind,Founder\n');
  assert.equal(parsed.candidates.length, 0);
  assert.equal(parsed.rejected[0]!.status, "invalid");
});

test("template variables are validated and values are substituted literally", () => {
  const result = renderStep({
    stepNumber: 1, delayMinutes: 0,
    subject: "{{ firstName }}, idea for {{company}}", body: "Hello {{firstName}}\n{{title}}",
  }, { firstName: "Aisha", lastName: "Khan", email: "aisha@controlled.dev", company: "Acme $& Co", title: "Founder" });
  assert.equal(result.subject, "Aisha, idea for Acme $& Co");
  assert.equal(result.body, "Hello Aisha\nFounder");
  assert.ok(templateErrors("{{secret}}").length > 0);
  assert.ok(templateErrors("{{firstName").length > 0);
});
