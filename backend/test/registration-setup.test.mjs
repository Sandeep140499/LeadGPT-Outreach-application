import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { parse } from "dotenv";
const run = promisify(execFile);
const script = fileURLToPath(new URL("../scripts/setup-registration.mjs", import.meta.url));
test("registration setup leaves an existing environment operator and credentials byte-for-byte intact", async () => {
  const directory = await mkdtemp(join(tmpdir(), "leadgpt-registration-"));
  try {
    const original = 'OPERATOR_EMAIL="existing@controlled.test"\nOPERATOR_PASSWORD_HASH="$2b$12$keep-this-exactly"\nNYLAS_API_KEY="private$fixture"\nDRY_RUN=false\n';
    await writeFile(join(directory, ".env"), original);
    const result = await run(process.execPath, [script], { cwd: directory });
    assert.equal(await readFile(join(directory, ".env"), "utf8"), original); assert.match(result.stdout, /already configured/);
    assert.equal(result.stdout.includes("private$fixture"), false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test("fresh registration setup creates a private token and JWT while preserving other settings", async () => {
  const directory = await mkdtemp(join(tmpdir(), "leadgpt-registration-"));
  try {
    await writeFile(join(directory, ".env.example"), 'OPERATOR_EMAIL=operator@example.com\nOPERATOR_PASSWORD_HASH=\nJWT_SECRET=\nNYLAS_API_KEY="private$fixture"\n');
    const result = await run(process.execPath, [script], { cwd: directory });
    const values = parse(await readFile(join(directory, ".env"), "utf8"));
    assert.equal(values.AUTH_MODE, "database"); assert.equal(values.OPERATOR_EMAIL, ""); assert.equal(values.OPERATOR_PASSWORD_HASH, "");
    assert.match(values.JWT_SECRET, /^[a-f0-9]{64}$/); assert.match(values.OPERATOR_REGISTRATION_TOKEN, /^[a-f0-9]{64}$/);
    assert.equal(values.NYLAS_API_KEY, "private$fixture"); assert.equal(result.stdout.includes(values.NYLAS_API_KEY), false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test("rerunning setup preserves an existing database registration token and signing secret", async () => {
  const directory = await mkdtemp(join(tmpdir(), "leadgpt-registration-"));
  try {
    const original = "AUTH_MODE=database\nOPERATOR_REGISTRATION_TOKEN=" + "12".repeat(32) + "\nJWT_SECRET=" + "34".repeat(32) + "\n";
    await writeFile(join(directory, ".env"), original);
    const result = await run(process.execPath, [script], { cwd: directory });
    assert.equal(await readFile(join(directory, ".env"), "utf8"), original); assert.match(result.stdout, /already exists/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
