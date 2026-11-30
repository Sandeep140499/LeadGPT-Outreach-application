import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = fileURLToPath(new URL("../scripts/setup-worker.mjs", import.meta.url));
test("worker setup preserves credentials and safely changes duplicate dry-run settings", () => {
  const folder = mkdtempSync(join(tmpdir(), "leadgpt-worker-setup-"));
  try {
    const original = "OPERATOR_PASSWORD_HASH=$2b$12$fixture-hash\nNYLAS_API_KEY=fixture-secret\nDRY_RUN=false\nexport DRY_RUN=false\nDAILY_SEND_LIMIT=7\n";
    writeFileSync(join(folder, ".env"), original);
    const output = execFileSync(process.execPath, [script], { cwd: folder, encoding: "utf8" });
    const result = readFileSync(join(folder, ".env"), "utf8");
    assert.ok(result.includes("OPERATOR_PASSWORD_HASH=$2b$12$fixture-hash"));
    assert.ok(result.includes("NYLAS_API_KEY=fixture-secret"));
    assert.equal(result.includes("DRY_RUN=false"), false); assert.ok(result.includes("DAILY_SEND_LIMIT=7"));
    assert.equal(output.includes("fixture-secret"), false);
    execFileSync(process.execPath, [script, "--live"], { cwd: folder });
    assert.equal(readFileSync(join(folder, ".env"), "utf8").includes("DRY_RUN=true"), false);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
