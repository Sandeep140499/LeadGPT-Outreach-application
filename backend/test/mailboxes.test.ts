import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import request from "supertest";
import { createFixture, FakeNylas } from "./helpers.js";
import { NylasApiError } from "../src/mailboxes/nylas.js";
import type { GrantDetails } from "../src/mailboxes/types.js";

const callback = "/api/mailboxes/nylas/callback";
function stateOf(response: { body: { authorizationUrl: string } }) {
  return new URL(response.body.authorizationUrl).searchParams.get("state")!;
}

test("mailbox list and connection require operator authentication", async () => {
  const { app } = await createFixture();
  await request(app).get("/api/mailboxes").expect(401);
  await request(app).post("/api/mailboxes/nylas/connect").send({}).expect(401);
});

test("missing Nylas configuration is reported without breaking login", async () => {
  const fixture = await createFixture(null);
  const agent = await fixture.loggedIn();
  const result = await agent.get("/api/mailboxes").expect(200);
  assert.equal(result.body.configured, false);
  await agent.post("/api/mailboxes/nylas/connect").send({}).expect(503);
});

test("connect uses a random, hashed, session-bound state and HttpOnly binding cookie", async () => {
  const fixture = await createFixture();
  const agent = await fixture.loggedIn();
  const response = await agent.post("/api/mailboxes/nylas/connect").send({}).expect(200);
  const state = stateOf(response);
  assert.match(state, /^[A-Za-z0-9_-]{43}$/);
  assert.match(String(response.headers["set-cookie"]), /HttpOnly/);
  const digest = createHash("sha256").update(state).digest("hex");
  assert.equal(fixture.states.entries.size, 1);
  assert.ok(fixture.states.entries.has(digest));
  assert.ok(!JSON.stringify([...fixture.states.entries.values()]).includes(state));
});

test("valid OAuth saves the verified mailbox and replay does not exchange twice", async () => {
  const provider = new FakeNylas();
  const fixture = await createFixture(provider);
  const agent = await fixture.loggedIn();
  const start = await agent.post("/api/mailboxes/nylas/connect").send({}).expect(200);
  const path = callback + "?code=fixture-code&state=" + stateOf(start);
  const result = await agent.get(path).expect(303);
  assert.equal(new URL(result.headers.location).searchParams.get("mailbox"), "connected");
  assert.equal(provider.exchangeCount, 1);
  assert.equal((await fixture.mailboxes.list()).length, 1);
  await agent.get(path).expect(303);
  assert.equal(provider.exchangeCount, 1);
  const list = await agent.get("/api/mailboxes").expect(200);
  assert.equal(list.body.mailboxes[0].email, "sender@example.com");
  assert.equal(list.body.mailboxes[0].status, "connected");
  assert.equal(list.body.mailboxes[0].grantId, undefined);
  assert.equal(list.body.mailboxes[0].revision, undefined);
});

test("a callback from another login session cannot consume a legitimate OAuth state", async () => {
  const provider = new FakeNylas();
  const fixture = await createFixture(provider);
  const first = await fixture.loggedIn();
  const second = await fixture.loggedIn();
  const start = await first.post("/api/mailboxes/nylas/connect").send({}).expect(200);
  const path = callback + "?code=fixture-code&state=" + stateOf(start);
  const rejected = await second.get(path).expect(303);
  assert.equal(new URL(rejected.headers.location).searchParams.get("mailbox"), "invalid_state");
  assert.equal(provider.exchangeCount, 0);
  assert.equal(fixture.states.entries.size, 1);
  await first.get(path).expect(303);
  assert.equal(provider.exchangeCount, 1);
});

test("expired state is rejected before token exchange", async () => {
  const provider = new FakeNylas();
  const fixture = await createFixture(provider);
  const agent = await fixture.loggedIn();
  const start = await agent.post("/api/mailboxes/nylas/connect").send({}).expect(200);
  for (const attempt of fixture.states.entries.values()) attempt.expiresAt = new Date(Date.now() - 1);
  const result = await agent.get(callback + "?code=fixture-code&state=" + stateOf(start)).expect(303);
  assert.equal(new URL(result.headers.location).searchParams.get("mailbox"), "invalid_state");
  assert.equal(provider.exchangeCount, 0);
});

test("provider cancellation consumes state and does not create a mailbox", async () => {
  const provider = new FakeNylas();
  const fixture = await createFixture(provider);
  const agent = await fixture.loggedIn();
  const start = await agent.post("/api/mailboxes/nylas/connect").send({}).expect(200);
  const result = await agent.get(callback + "?error=access_denied&state=" + stateOf(start)).expect(303);
  assert.equal(new URL(result.headers.location).searchParams.get("mailbox"), "cancelled");
  assert.equal(provider.exchangeCount, 0);
  assert.equal(fixture.states.entries.size, 0);
  assert.equal((await fixture.mailboxes.list()).length, 0);
});

test("invalid or blocked provider grants are not saved as connected", async () => {
  const provider = new FakeNylas();
  provider.grant.blocked = true;
  const fixture = await createFixture(provider);
  const agent = await fixture.loggedIn();
  const start = await agent.post("/api/mailboxes/nylas/connect").send({}).expect(200);
  const result = await agent.get(callback + "?code=fixture-code&state=" + stateOf(start)).expect(303);
  assert.equal(new URL(result.headers.location).searchParams.get("mailbox"), "failed");
  assert.equal((await fixture.mailboxes.list()).length, 0);
});

test("status checks identify expired grants without exposing provider IDs", async () => {
  const provider = new FakeNylas();
  const fixture = await createFixture(provider);
  const row = await fixture.mailboxes.saveConnected(provider.grant);
  provider.grant.grantStatus = "invalid";
  const agent = await fixture.loggedIn();
  const result = await agent.post("/api/mailboxes/" + row.id + "/refresh").send({}).expect(200);
  assert.equal(result.body.mailbox.status, "needs_reauth");
  assert.equal(result.body.mailbox.grantId, undefined);
});

test("transient provider errors do not mark a grant expired", async () => {
  const provider = new FakeNylas();
  const fixture = await createFixture(provider);
  const row = await fixture.mailboxes.saveConnected(provider.grant);
  provider.getGrant = async () => { throw new NylasApiError(503, "server_error"); };
  const agent = await fixture.loggedIn();
  await agent.post("/api/mailboxes/" + row.id + "/refresh").send({}).expect(502);
  assert.equal((await fixture.mailboxes.find(row.id))!.status, "connected");
});

test("disconnect blocks the mailbox first and retries safely after provider failure", async () => {
  const provider = new FakeNylas();
  const fixture = await createFixture(provider);
  const row = await fixture.mailboxes.saveConnected(provider.grant);
  const agent = await fixture.loggedIn();
  provider.revokeGrant = async () => { throw new NylasApiError(503, "server_error"); };
  await agent.post("/api/mailboxes/" + row.id + "/disconnect").send({}).expect(502);
  assert.equal((await fixture.mailboxes.find(row.id))!.status, "disconnecting");
  provider.revokeGrant = async () => { provider.revokeCount++; };
  await agent.post("/api/mailboxes/" + row.id + "/disconnect").send({}).expect(200);
  assert.equal((await fixture.mailboxes.find(row.id))!.status, "disconnected");
  await agent.post("/api/mailboxes/" + row.id + "/disconnect").send({}).expect(200);
  assert.equal(provider.revokeCount, 1);
  assert.deepEqual((await agent.get("/api/mailboxes").expect(200)).body.mailboxes, []);
});

test("a stale refresh cannot restore a disconnected mailbox", async () => {
  const provider = new FakeNylas();
  const fixture = await createFixture(provider);
  const row = await fixture.mailboxes.saveConnected(provider.grant);
  const agent = await fixture.loggedIn();
  let startRefresh!: () => void;
  let releaseRefresh!: (value: GrantDetails) => void;
  const started = new Promise<void>(resolve => { startRefresh = resolve; });
  const pendingGrant = new Promise<GrantDetails>(resolve => { releaseRefresh = resolve; });
  provider.getGrant = async () => { startRefresh(); return pendingGrant; };
  const pending = agent.post("/api/mailboxes/" + row.id + "/refresh").send({}).then(value => value);
  await started;
  await agent.post("/api/mailboxes/" + row.id + "/disconnect").send({}).expect(200);
  releaseRefresh(structuredClone(provider.grant));
  const result = await pending;
  assert.equal(result.status, 200);
  assert.equal(result.body.mailbox.status, "disconnected");
  assert.equal((await fixture.mailboxes.find(row.id))!.status, "disconnected");
});

test("malformed mailbox identifiers produce a client error", async () => {
  const fixture = await createFixture();
  const agent = await fixture.loggedIn();
  await agent.post("/api/mailboxes/not-an-id/disconnect").send({}).expect(400);
});
