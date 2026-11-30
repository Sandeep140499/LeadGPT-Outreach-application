import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "dotenv";
import { publicOrigin, registerWebhook, setEnvValue, rawDockerEnv } from "../scripts/webhook-setup-lib.mjs";

const config = { NYLAS_API_KEY: "private-fixture-key", NYLAS_API_URI: "https://api.us.nylas.com" };
const secret = "fixture-secret-" + "ab".repeat(24);
function provider(responses = []) {
  const calls = [];
  const fetcher = async (input, options = {}) => {
    const url = new URL(input); calls.push({ url, options });
    if (url.host === "demo.trycloudflare.com") return new Response(url.searchParams.get("challenge"));
    const next = responses.shift(); assert.ok(next, "Unexpected provider request");
    return Response.json(next.data ?? { data: { id: "hook-1", webhook_secret: secret } }, { status: next.status ?? 200 });
  };
  return { calls, fetcher };
}
test("webhook setup accepts public HTTPS origins and rejects local or credential-bearing URLs", () => {
  assert.equal(publicOrigin("https://demo.trycloudflare.com/api/webhooks/nylas"), "https://demo.trycloudflare.com");
  for (const value of ["http://demo.trycloudflare.com", "https://localhost", "https://127.0.0.1", "https://host.internal", "https://u:p@example.com", "https://example.com?token=private", "https://example.com/other"]) assert.throws(() => publicOrigin(value));
});
test("webhook creation probes the exact challenge and requests created and updated messages", async () => {
  const p = provider([{}]); const result = await registerWebhook(config, "https://demo.trycloudflare.com", p.fetcher);
  assert.deepEqual(result, { id: "hook-1", secret, reused: false }); assert.equal(p.calls.length, 2);
  const call = p.calls[1]; assert.equal(call.url.pathname, "/v3/webhooks"); assert.equal(call.options.method, "POST");
  const body = JSON.parse(call.options.body); assert.deepEqual(body.trigger_types, ["message.created", "message.updated"]);
  assert.equal(body.compressed_delivery, false); assert.equal(body.webhook_url, "https://demo.trycloudflare.com/api/webhooks/nylas");
});
test("failed public challenges prevent provider mutation", async () => {
  let calls = 0; await assert.rejects(registerWebhook(config, "https://demo.trycloudflare.com", async () => { calls++; return new Response("wrong challenge"); }), /challenge failed/);
  assert.equal(calls, 1);
});
test("existing destinations are reactivated and retain their locally saved secret", async () => {
  const p = provider([{ data: { data: { id: "hook-1" } } }]);
  const result = await registerWebhook({ ...config, NYLAS_WEBHOOK_ID: "hook-1", NYLAS_WEBHOOK_SECRET: secret, APP_URL: "https://old.trycloudflare.com" }, "https://demo.trycloudflare.com", p.fetcher);
  assert.equal(result.reused, true); assert.equal(result.secret, secret); assert.equal(p.calls.length, 2);
  assert.equal(p.calls[1].options.method, "PUT"); assert.equal(JSON.parse(p.calls[1].options.body).status, "active");
});
test("explicit rotation updates the existing destination and uses the rotate-secret endpoint", async () => {
  const p = provider([{ data: { data: { id: "hook-1" } } }, {}]);
  const result = await registerWebhook({ ...config, NYLAS_WEBHOOK_ID: "hook-1", NYLAS_WEBHOOK_SECRET: "old-secret" }, "https://demo.trycloudflare.com", p.fetcher, true);
  assert.equal(result.secret, secret); assert.equal(p.calls[2].url.pathname, "/v3/webhooks/rotate-secret/hook-1"); assert.equal(p.calls[2].options.method, "POST");
});
test("deleted destinations are replaced and provider errors do not reveal secrets", async () => {
  const p = provider([{ status: 404 }, {}]);
  assert.equal((await registerWebhook({ ...config, NYLAS_WEBHOOK_ID: "removed" }, "https://demo.trycloudflare.com", p.fetcher)).id, "hook-1");
  const rejected = provider([{ status: 403, data: { error: "private-fixture-key" } }]);
  await assert.rejects(registerWebhook(config, "https://demo.trycloudflare.com", rejected.fetcher), error => error.message.includes("403") && !error.message.includes(config.NYLAS_API_KEY));
});
test("environment updates preserve login hashes and unrelated settings exactly", () => {
  const original = 'OPERATOR_PASSWORD_HASH="$2b$12$abc"\nNYLAS_API_KEY="keep-this-private"\nAPP_URL="old"\n';
  const updated = setEnvValue(original, "APP_URL", "https://demo.trycloudflare.com");
  assert.equal(parse(updated).OPERATOR_PASSWORD_HASH, "$2b$12$abc"); assert.equal(parse(updated).NYLAS_API_KEY, "keep-this-private");
  assert.equal(parse(updated).APP_URL, "https://demo.trycloudflare.com"); assert.equal(updated.includes('OPERATOR_PASSWORD_HASH="$2b$12$abc"'), true);
  assert.throws(() => setEnvValue(original, "APP_URL", "injected\nSECRET=value"));
});
test("Docker raw environment preserves dollar signs without adding literal dotenv quotes", () => {
  const values = parse('OPERATOR_PASSWORD_HASH="$2b$12$abc"\nJWT_SECRET="a$private-value"\n'); const output = rawDockerEnv(values);
  assert.ok(output.includes("OPERATOR_PASSWORD_HASH=$2b$12$abc\n")); assert.ok(output.includes("JWT_SECRET=a$private-value\n"));
  assert.throws(() => rawDockerEnv({ JWT_SECRET: "two\nlines" }));
});
