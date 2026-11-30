import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { gzipSync } from "node:zlib";
import { test } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";
import { classifyReply } from "../src/replies/classify.js";
import { matchReply } from "../src/replies/match.js";
import { canonicalEmail, normalizeMessage, parseNotification } from "../src/replies/message.js";
import { NylasReplyReader } from "../src/replies/nylas.js";
import type { IncomingMessage, MatchJob, ReplyQueries } from "../src/replies/types.js";
import { createFixture } from "./helpers.js";

const secret = "webhook-fixture-secret-" + "ab".repeat(20);
const sign = (body: string | Buffer) => createHmac("sha256", secret).update(body).digest("hex");
function message(body = "Sounds good — can we do a quick call Thursday?", extra: Record<string, unknown> = {}): IncomingMessage {
  return normalizeMessage({ id: "inbound-1", grant_id: "grant-1", thread_id: "thread-1", subject: "Re: Hello", from: [{ email: "prospect@controlled.test", name: "Prospect" }], to: [{ email: "sender@controlled.test" }], body, ...extra });
}
const job: MatchJob = { id: "job-1", campaignId: "campaign-1", prospectId: "prospect-1", mailboxId: "mailbox-1", mailboxEmail: "sender@controlled.test", recipient: "prospect@controlled.test", messageId: "outgoing-1", threadId: "thread-1", rfcMessageId: "<outgoing-1@controlled.test>", completedAt: new Date("2025-01-01") };
const queries: ReplyQueries = {
  async inbox() { return { replies: [], total: 0 }; },
  async status() { return { pending: 0, needsReview: 0, blocked: 0, lastReceivedAt: null, lastMatchedAt: null, events: [] }; },
  async dashboard() { return { prospects: 0, sent: 0, replies: 0, interested: 0, failed: 0, activeCampaigns: 0, simulated: 0, unconfirmed: 0 }; },
  async retryEvent() { return false; }, async dismissEvent() { return false; },
};
async function fixture(configured = true) {
  const base = await createFixture(); let accepted = 0;
  const app = createApp(base.config, base.sessions, async () => {}, undefined, undefined, undefined, {
    secret: configured ? secret : null, publicApiUrl: "https://fixture.example", queries,
    async accept() { accepted++; return { duplicate: false, matched: false }; },
  });
  return { app, accepted: () => accepted };
}

test("provided classification examples map to the four required labels", () => {
  const samples = [
    ["Sounds good — can we do a quick call Thursday?", "INTERESTED"],
    ["Not interested, please remove me from your list.", "NOT_INTERESTED"],
    ["I am out of office until April 5th with limited access to email.", "OOO_AUTOMATED"],
    ["Who is this and how did you get my email?", "OTHER"],
    ["Thanks, please send more info about pricing.", "INTERESTED"],
  ];
  for (const [body, expected] of samples) assert.equal(classifyReply(message(body)), expected);
});
test("automated headers take priority and quoted campaign text is not classified as the reply", () => {
  assert.equal(classifyReply(message("Thanks", { headers: [{ name: "Auto-Submitted", value: "auto-replied" }] })), "OOO_AUTOMATED");
  const reply = message('<p>No thanks, not interested.</p><blockquote><p>I am interested, send pricing.</p></blockquote>');
  assert.equal(reply.bodyText.includes("send pricing"), false); assert.equal(classifyReply(reply), "NOT_INTERESTED");
});
test("a sender plus a known thread matches, while unrelated senders and threads do not", () => {
  assert.equal(matchReply(message(), [job]).kind, "matched");
  assert.equal(matchReply(message("Test", { from: [{ email: "unrelated@controlled.test" }] }), [job]).kind, "none");
  assert.equal(matchReply(message("Test", { thread_id: "unrelated-thread" }), [job]).kind, "none");
});
test("explicit parent headers disambiguate campaigns sharing the same thread", () => {
  const another = { ...job, id: "job-2", campaignId: "campaign-2", rfcMessageId: "<outgoing-2@controlled.test>" };
  assert.equal(matchReply(message(), [job, another]).kind, "ambiguous");
  const result = matchReply(message("Hi", { headers: [{ name: "In-Reply-To", value: "<outgoing-2@controlled.test>" }] }), [job, another]);
  assert.equal(result.kind, "matched"); if (result.kind === "matched") assert.equal(result.job.campaignId, "campaign-2");
});
test("Gmail plus aliases normalize for sender comparison but self-replies require explicit parents", () => {
  assert.equal(canonicalEmail("First.Last+test@gmail.com"), "firstlast@gmail.com");
  assert.equal(canonicalEmail("first.last+test@company.test"), "first.last+test@company.test");
  const aliasJob = { ...job, recipient: "person+test@gmail.com" };
  assert.equal(matchReply(message("Hi", { from: [{ email: "person@gmail.com" }] }), [aliasJob]).kind, "matched");
  const selfJob = { ...aliasJob, mailboxEmail: "person@gmail.com" };
  assert.equal(matchReply(message("Hi", { from: [{ email: "person@gmail.com" }] }), [selfJob]).kind, "none");
  assert.equal(matchReply(message("Hi", { from: [{ email: "person@gmail.com" }], headers: [{ name: "In-Reply-To", value: job.rfcMessageId }] }), [selfJob]).kind, "matched");
});
test("outgoing echoes and historic notifications are ignored, and in-flight ambiguity waits", () => {
  assert.equal(matchReply(message("Test", { id: job.messageId }), [job]).kind, "none");
  assert.equal(matchReply(message("Test", { date: 1 }), [job]).kind, "none");
  assert.equal(matchReply(message(), [job], true).kind, "wait");
  assert.equal(matchReply(message("Hi", { headers: [{ name: "In-Reply-To", value: job.rfcMessageId }] }), [job], true).kind, "matched");
});
test("unknown notification types are ignored and message notifications require grant identity", () => {
  assert.equal(parseNotification({ type: "grant.created" }), null);
  assert.throws(() => parseNotification({ type: "message.created", data: { object: { id: "only-message" } } }), /grant identifiers/);
});
test("handshake is public, echoes exactly and is available before configuring the secret", async () => {
  const f = await fixture(false);
  const response = await request(f.app).get("/api/webhooks/nylas?challenge=challenge-123").expect(200);
  assert.equal(response.text, "challenge-123"); assert.equal(response.headers["content-length"], "13");
  await request(f.app).get("/api/webhooks/nylas").expect(400);
  await request(f.app).post("/api/webhooks/nylas").send({}).expect(503);
});
test("raw-body HMAC is checked before parsing JSON and browser origin/cookie guards", async () => {
  const f = await fixture();
  const body = JSON.stringify({ type: "message.created", id: "event-1", data: { object: { id: "message-1", grant_id: "grant-1", from: [{ email: "prospect@controlled.test" }], body: "Hi" } } }, null, 2);
  await request(f.app).post("/api/webhooks/nylas").set("Content-Type", "application/json").set("Origin", "https://nylas.example").set("X-Nylas-Signature", sign(body)).send(body).expect(202);
  assert.equal(f.accepted(), 1);
  await request(f.app).post("/api/webhooks/nylas").set("Content-Type", "application/json").set("X-Nylas-Signature", sign(body)).send(body + " ").expect(401);
  await request(f.app).post("/api/webhooks/nylas").set("Content-Type", "application/json").send("not-json").expect(401);
  assert.equal(f.accepted(), 1);
});
test("gzip is authenticated over compressed bytes before bounded decompression", async () => {
  const f = await fixture();
  const bytes = gzipSync(Buffer.from(JSON.stringify({ type: "message.created", data: { object: { id: "message-1", grant_id: "grant-1", body: "Hi" } } })));
  await request(f.app).post("/api/webhooks/nylas").set("Content-Type", "application/octet-stream").set("Content-Encoding", "gzip").set("X-Nylas-Signature", sign(bytes)).send(bytes).expect(202);
  assert.equal(f.accepted(), 1);
});
test("inbox, dashboard and notification actions require operator authentication", async () => {
  const f = await fixture();
  await request(f.app).get("/api/inbox").expect(401);
  await request(f.app).get("/api/dashboard").expect(401);
  await request(f.app).post("/api/inbox/events/" + "ab".repeat(32) + "/retry").send({}).expect(401);
});

test("message lookup includes headers, keeps its key server-side, and verifies the returned identity", async () => {
  let called = false;
  const config = { apiUri: "https://api.us.nylas.com" as const, apiKey: "fixture-key", clientId: "fixture-client", redirectUri: "http://localhost:4000/api/mailboxes/nylas/callback" };
  const reader = new NylasReplyReader(config, async (input, options) => {
    called = true; assert.equal(String(input), "https://api.us.nylas.com/v3/grants/grant-1/messages/inbound-1?fields=include_headers");
    assert.equal(new Headers(options?.headers).get("Authorization"), "Bearer fixture-key"); assert.ok(options?.signal);
    return Response.json({ data: { id: "inbound-1", grant_id: "grant-1", body: "Not interested", headers: [{ name: "In-Reply-To", value: "<outgoing@controlled.test>" }] } });
  });
  const result = await reader.getMessage("grant-1", "inbound-1"); assert.equal(called, true); assert.equal(result.headers.length, 1); assert.equal(result.bodyText, "Not interested");
  const wrongMailbox = new NylasReplyReader(config, async () => Response.json({ data: { id: "inbound-1", grant_id: "another-grant", body: "Hi" } }));
  await assert.rejects(wrongMailbox.getMessage("grant-1", "inbound-1"), /identity/);
});
