import assert from "node:assert/strict";
import { test } from "node:test";
import { NylasSender, SendFailure, htmlBody } from "../src/sending/nylas.js";
import type { NylasConfig } from "../src/config.js";

const config: NylasConfig = { apiKey: "fixture-key", clientId: "fixture-client", apiUri: "https://api.us.nylas.com", redirectUri: "http://localhost:4000/api/mailboxes/nylas/callback" };
const payload = { to: [{ name: "Aisha", email: "aisha@controlled.test" }], subject: "Hello Aisha", body: "<div>Test</div>" };

test("Nylas sends JSON with a stable key, US host and no scheduled-send timestamp", async () => {
  const sender = new NylasSender(config, async (input, options) => {
    assert.equal(String(input), "https://api.us.nylas.com/v3/grants/grant%2Ffixture/messages/send?fields=include_basic_headers");
    assert.equal(options!.method, "POST");
    const headers = new Headers(options!.headers);
    assert.equal(headers.get("Authorization"), "Bearer fixture-key");
    assert.equal(headers.get("Idempotency-Key"), "one-stable-key");
    assert.deepEqual(JSON.parse(String(options!.body)), payload);
    return Response.json({ request_id: "request-1", data: { id: "message-1", thread_id: "thread-1", headers: [{ name: "Message-ID", value: "<rfc-message-1>" }] } });
  });
  assert.deepEqual(await sender.send("grant/fixture", payload, "one-stable-key"), { messageId: "message-1", threadId: "thread-1", rfcMessageId: "<rfc-message-1>", requestId: "request-1" });
});

test("429 honors numeric Retry-After and exposes no provider body or secret", async () => {
  const sender = new NylasSender(config, async () => Response.json({ request_id: "req-limit", error: { message: "PRIVATE provider content" } }, { status: 429, headers: { "Retry-After": "90" } }));
  await assert.rejects(sender.send("grant", payload, "key"), error => error instanceof SendFailure && error.kind === "rate_limited" && error.retryAfterMs === 90000 && !error.message.includes("PRIVATE"));
});

test("timeouts, 5xx, ambiguous provider errors and queued responses are not treated as confirmed sends", async () => {
  for (const status of [402, 408, 409, 422, 500, 503, 504, 202]) {
    const sender = new NylasSender(config, async () => Response.json({ data: { id: "maybe", thread_id: "maybe-thread" } }, { status }));
    await assert.rejects(sender.send("grant", payload, "key"), error => error instanceof SendFailure && error.kind === "ambiguous");
  }
  const timeout = new NylasSender(config, async () => { throw new Error("timeout with private data"); });
  await assert.rejects(timeout.send("grant", payload, "key"), error => error instanceof SendFailure && error.kind === "ambiguous" && !error.message.includes("private"));
});

test("explicit client rejections are terminal, while malformed success remains uncertain", async () => {
  for (const status of [400, 401, 403, 404]) {
    const sender = new NylasSender(config, async () => Response.json({ error: {} }, { status }));
    await assert.rejects(sender.send("grant", payload, "key"), error => error instanceof SendFailure && error.kind === "rejected");
  }
  const invalid = new NylasSender(config, async () => Response.json({ data: { id: "missing-thread" } }));
  await assert.rejects(invalid.send("grant", payload, "key"), error => error instanceof SendFailure && error.kind === "ambiguous");
});

test("plain-text templates and contact fields cannot inject email HTML", () => {
  assert.equal(htmlBody('Hello <script> & "quoted"\nNext line'), "<div>Hello &lt;script&gt; &amp; &quot;quoted&quot;<br>Next line</div>");
});
