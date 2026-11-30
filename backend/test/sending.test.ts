import assert from "node:assert/strict";
import { test } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";
import { SendingEngine } from "../src/sending/engine.js";
import { SendFailure } from "../src/sending/nylas.js";
import { LEASE_MS, SAFE_REPLAY_MS, type SendPayload, type SendProvider } from "../src/sending/types.js";
import { createFixture, FakeNylas, fixturePassword } from "./helpers.js";
import { MemorySending } from "./sending-memory.js";

export async function sendingFixture(mode: "dry_run" | "live" = "dry_run", dailyLimit = 20) {
  const nylas = new FakeNylas();
  const base = await createFixture(nylas);
  const mailbox = await base.mailboxes.saveConnected(nylas.grant);
  const steps = [{ stepNumber: 1, delayMinutes: 0, subject: "Hello {{firstName}}", body: "Hello {{company}}\nBest,\nSandeep" },
    { stepNumber: 2, delayMinutes: 5, subject: "Following up {{firstName}}", body: "A second note\nSandeep" }];
  const campaign = await base.campaigns.create({ name: "Worker test", mailboxId: mailbox.id, steps });
  await base.campaigns.importProspects(campaign.id, Array.from({ length: 5 }, (_, index) => ({ firstName: "Name" + index, lastName: "Test", email: "person" + index + "@controlled.test", company: "Acme <script>", title: "Developer" })));
  const store = new MemorySending(base.campaigns, base.mailboxes);
  const config = { dryRun: mode === "dry_run", pollMs: 3000, maxAttempts: 3, dailyLimit };
  let clock = new Date("2026-11-30T09:00:00Z");
  const calls: Array<{ key: string; payload: SendPayload }> = [];
  const provider: SendProvider = { async send(_grant, payload, key) { calls.push({ key, payload: structuredClone(payload) }); return { messageId: "message-" + calls.length, threadId: "thread-" + calls.length, rfcMessageId: "<rfc-" + calls.length + ">" }; } };
  const logs: Record<string, unknown>[] = [];
  const engine = new SendingEngine(store, provider, config, () => new Date(clock), value => logs.push(value));
  const app = createApp(base.config, base.sessions, async () => {}, { provider: base.provider, states: base.states, mailboxes: base.mailboxes }, { store: base.campaigns, mailboxes: base.mailboxes }, { store, config, providerConfigured: true });
  const agent = request.agent(app);
  await agent.post("/api/auth/login").send({ email: base.config.operatorEmail, password: fixturePassword }).expect(200);
  async function activate() { return store.activate(campaign.id, campaign.revision, mode, mailbox, clock); }
  return { ...base, app, agent, mailbox, campaign, store, config, calls, logs, engine, provider, activate, now: () => new Date(clock), advance: (milliseconds: number) => { clock = new Date(clock.getTime() + milliseconds); } };
}

test("sending routes require login and activation requires five controlled recipients", async () => {
  const f = await sendingFixture();
  await request(f.app).get("/api/sending/config").expect(401);
  const path = "/api/campaigns/" + f.campaign.id + "/activate";
  await f.agent.post(path).send({ revision: f.campaign.revision, mode: "dry_run", controlledAddressesConfirmed: false }).expect(400);
  for (const [id] of [...f.campaigns.prospects].slice(2)) f.campaigns.prospects.delete(id);
  const result = await f.agent.post(path).send({ revision: f.campaign.revision, mode: "dry_run", controlledAddressesConfirmed: true }).expect(409);
  assert.match(result.body.error, /at least five/);
});

test("activation is idempotent and mode and sequence become immutable", async () => {
  const f = await sendingFixture();
  const path = "/api/campaigns/" + f.campaign.id + "/activate";
  const body = { revision: f.campaign.revision, mode: "dry_run", controlledAddressesConfirmed: true };
  await f.agent.post(path).send(body).expect(200);
  await f.agent.post(path).send(body).expect(200);
  assert.equal(f.store.jobs.size, 5);
  await f.agent.patch("/api/campaigns/" + f.campaign.id).send({ ...f.campaign, revision: f.campaigns.campaigns.get(f.campaign.id)!.revision }).expect(409);
  await f.agent.post(path).send({ ...body, mode: "live" }).expect(409);
});

test("dry runs log intended emails and never call the provider or count real sends", async () => {
  const f = await sendingFixture(); await f.activate();
  for (let i = 0; i < 5; i++) await f.engine.tick();
  await f.store.reconcile(f.now(), 3);
  assert.equal(f.calls.length, 0);
  assert.equal(f.logs.filter(row => row.event === "dry_run").length, 5);
  assert.equal([...f.store.jobs.values()].filter(row => row.status === "simulated").length, 5);
  assert.ok([...f.campaigns.prospects.values()].every(row => row.currentStep === 0 && row.simulatedStep === 1));
  assert.ok(String(f.logs[0]!.body).includes("&lt;script&gt;"));
});

test("follow-up delay starts at successful completion and repeated reconciliation does not duplicate jobs", async () => {
  const f = await sendingFixture("live"); await f.activate();
  await f.engine.tick();
  f.advance(120000); await f.store.reconcile(f.now(), 3); await f.store.reconcile(f.now(), 3);
  const next = [...f.store.jobs.values()].filter(row => row.stepNumber === 2);
  assert.equal(next.length, 1);
  assert.equal(next[0]!.dueAt.getTime(), f.now().getTime() + 180000);
  assert.equal(f.calls.length, 1);
});

test("concurrent workers claim each logical send once and serialize one mailbox", async () => {
  const f = await sendingFixture("live"); await f.activate();
  await Promise.all(Array.from({ length: 12 }, () => f.engine.tick()));
  for (let cycle = 0; cycle < 3; cycle++) { f.advance(4000); for (let i = 0; i < 6; i++) await f.engine.tick(); }
  assert.equal(f.calls.length, 5);
  assert.equal(new Set(f.calls.map(row => row.key)).size, 5);
});

test("quota is atomic, retries reserve once, and exhausted jobs defer to the next UTC day", async () => {
  const f = await sendingFixture("live", 2); await f.activate();
  for (let i = 0; i < 5; i++) await f.engine.tick();
  assert.equal(f.calls.length, 2);
  const deferred = [...f.store.jobs.values()].filter(row => row.status === "queued" && row.stepNumber === 1);
  assert.equal(deferred.length, 3);
  assert.ok(deferred.every(row => row.dueAt.toISOString() === "2026-12-01T00:00:00.000Z"));
  const sample = [...f.store.jobs.values()][0]!;
  const reserved = await Promise.all(Array.from({ length: 10 }, () => f.store.reserveQuota(sample, "2026-11-30", 2)));
  assert.ok(reserved.every(Boolean));
  assert.equal((await f.store.report(f.campaign.id, 2, f.now())).quota!.used, 2);
});

test("429 retries honor Retry-After, rotate the cached failure key and retain the exact payload", async () => {
  const f = await sendingFixture("live"); await f.activate();
  let attempts = 0;
  const keys: string[] = []; const payloads: string[] = [];
  f.provider.send = async (_grant, payload, key) => {
    keys.push(key); payloads.push(JSON.stringify(payload));
    if (attempts++ === 0) throw new SendFailure("rate limited", "rate_limited", 90000, 429);
    return { messageId: "after-limit", threadId: "after-limit-thread" };
  };
  await f.engine.tick();
  const first = [...f.store.jobs.values()][0]!;
  assert.equal(first.status, "queued"); assert.equal(first.dueAt.getTime() - f.now().getTime(), 90000);
  for (const job of [...f.store.jobs.values()].slice(1)) job.dueAt = new Date("2027-01-01");
  f.advance(90000); await f.engine.tick();
  assert.notEqual(keys[0], keys[1]); assert.equal(payloads[0], payloads[1]); assert.equal(first.status, "sent");
});

test("ambiguous failures keep the provider key and payload, then halt as unknown at the attempt limit", async () => {
  const f = await sendingFixture("live"); await f.activate();
  const keys: string[] = [];
  f.provider.send = async (_grant, _payload, key) => { keys.push(key); throw new SendFailure("network result unknown", "ambiguous"); };
  for (const job of [...f.store.jobs.values()].slice(1)) job.dueAt = new Date("2027-01-01");
  await f.engine.tick(); f.advance(30000); await f.engine.tick(); f.advance(60000); await f.engine.tick();
  const first = [...f.store.jobs.values()][0]!;
  assert.equal(first.status, "unknown"); assert.equal(new Set(keys).size, 1); assert.equal(first.attempts, 3);
  await f.store.reconcile(f.now(), 3);
  assert.equal([...f.campaigns.prospects.values()][0]!.status, "failed");
  assert.equal([...f.store.jobs.values()].filter(row => row.stepNumber === 2).length, 0);
});

test("crash after provider acceptance recovers with the same key and does not duplicate delivery", async () => {
  const f = await sendingFixture("live"); await f.activate();
  const accepted = new Map<string, { messageId: string; threadId: string }>();
  f.provider.send = async (_grant, _payload, key) => {
    if (!accepted.has(key)) accepted.set(key, { messageId: "accepted-" + accepted.size, threadId: "thread-" + accepted.size });
    return accepted.get(key)!;
  };
  const complete = f.store.complete.bind(f.store); let crash = true;
  f.store.complete = async (...args) => { if (crash) { crash = false; throw new Error("simulated database outage"); } await complete(...args); };
  for (const job of [...f.store.jobs.values()].slice(1)) job.dueAt = new Date("2027-01-01");
  await assert.rejects(f.engine.tick(), /database outage/);
  assert.equal([...f.store.jobs.values()][0]!.status, "sending");
  f.advance(LEASE_MS + 1); await f.engine.tick();
  assert.equal(accepted.size, 1); assert.equal([...f.store.jobs.values()][0]!.status, "sent");
});

test("a stale claim before dispatch is safe to reclaim; expired ambiguous keys are not replayed", async () => {
  const f = await sendingFixture("live"); await f.activate();
  const claimed = await f.store.claim(f.now(), true); assert.ok(claimed);
  f.advance(LEASE_MS + 1); await f.engine.tick(); assert.equal(f.calls.length, 1);
  const another = [...f.store.jobs.values()].find(row => row.status === "queued" && row.stepNumber === 1)!;
  another.status = "sending"; another.claimToken = "stale"; another.leaseUntil = new Date(0); another.keyStartedAt = new Date(f.now().getTime() - SAFE_REPLAY_MS - 1); another.attempts = 1;
  await f.store.reconcile(f.now(), 3); assert.equal(another.status, "unknown"); assert.equal(f.calls.length, 1);
});

test("a reply arriving during preparation cancels dispatch and releases quota", async () => {
  const f = await sendingFixture("live"); await f.activate();
  const begin = f.store.begin.bind(f.store);
  f.store.begin = async (...args) => { const result = await begin(...args); f.campaigns.prospects.get(args[0].prospectId)!.status = "replied"; return result; };
  await f.engine.tick(); assert.equal(f.calls.length, 0);
  assert.equal([...f.store.jobs.values()][0]!.status, "cancelled");
  assert.equal((await f.store.report(f.campaign.id, 20, f.now())).quota!.used, 0);
});

test("stop cancels future jobs; an already accepted send remains in history without scheduling a follow-up", async () => {
  const f = await sendingFixture("live"); await f.activate();
  f.provider.send = async () => { await f.store.stop(f.campaign.id, f.now()); return { messageId: "in-flight", threadId: "in-flight-thread" }; };
  await f.engine.tick(); await f.store.reconcile(f.now(), 3);
  assert.equal([...f.store.jobs.values()].filter(row => row.status === "sent").length, 1);
  assert.equal([...f.store.jobs.values()].filter(row => row.stepNumber === 2).length, 0);
  assert.equal([...f.campaigns.prospects.values()][0]!.currentStep, 1);
  assert.equal([...f.campaigns.prospects.values()][0]!.status, "cancelled");
});

test("DRY_RUN workers leave live jobs untouched and a disconnected mailbox cannot dispatch", async () => {
  const f = await sendingFixture("live"); await f.activate();
  const dryEngine = new SendingEngine(f.store, f.provider, { ...f.config, dryRun: true }, f.now, () => {});
  await dryEngine.tick(); assert.equal(f.calls.length, 0);
  await f.mailboxes.setStatus(f.mailbox.id, f.mailbox.revision, "disconnected");
  await f.engine.tick(); assert.equal(f.calls.length, 0); assert.equal([...f.store.jobs.values()][0]!.status, "cancelled");
});

test("job monitoring distinguishes sent from simulated and reports worker heartbeat", async () => {
  const f = await sendingFixture(); await f.activate(); await f.engine.tick();
  await f.store.heartbeat("fixture-worker", true, new Date());
  const report = await f.agent.get("/api/campaigns/" + f.campaign.id + "/sending").expect(200);
  assert.equal(report.body.report.counts.simulated, 1); assert.equal(report.body.report.counts.sent, 0);
  const config = await f.agent.get("/api/sending/config").expect(200);
  assert.equal(config.body.workers.online, true); assert.equal(config.body.liveEnabled, false);
});

test("a UTC midnight rollover before dispatch requires a reservation in the new day", async () => {
  const f = await sendingFixture("live");
  f.advance(15 * 3600000 - 100);
  await f.activate();
  const begin = f.store.begin.bind(f.store); let crossMidnight = true;
  f.store.begin = async (...args) => { const result = await begin(...args); if (crossMidnight) { crossMidnight = false; f.advance(200); } return result; };
  await f.engine.tick(); assert.equal(f.calls.length, 0);
  assert.equal([...f.store.quota.values()].reduce((sum, values) => sum + values.size, 0), 0);
  await f.engine.tick(); assert.equal(f.calls.length, 1);
  assert.equal((await f.store.report(f.campaign.id, 20, f.now())).quota!.day, "2026-12-01");
});

test("a draft can explicitly select a replacement connection without losing prospects or steps", async () => {
  const f = await sendingFixture();
  await f.mailboxes.setStatus(f.mailbox.id, f.mailbox.revision, "disconnected");
  const replacement = await f.mailboxes.saveConnected({ id: "replacement-grant", email: f.mailbox.email, provider: "google", grantStatus: "valid", blocked: false, scopes: ["email.send"] });
  const settings = await f.agent.get("/api/sending/config").expect(200);
  assert.deepEqual(settings.body.connectedMailboxes.map((mailbox: { id: string }) => mailbox.id), [replacement.id]);
  assert.equal(settings.body.connectedMailboxes[0].grantId, undefined);
  const report = await f.agent.get("/api/campaigns/" + f.campaign.id + "/sending").expect(200);
  assert.equal(report.body.mailbox.status, "disconnected");
  const activated = await f.agent.post("/api/campaigns/" + f.campaign.id + "/activate")
    .send({ revision: f.campaign.revision, mode: "dry_run", controlledAddressesConfirmed: true }).expect(409);
  assert.match(activated.body.error, /mailbox saved on this campaign/);
  const changed = await f.agent.post("/api/campaigns/" + f.campaign.id + "/mailbox")
    .send({ mailboxId: replacement.id, revision: f.campaign.revision, name: "Must not replace the name", steps: [] }).expect(200);
  assert.equal(changed.body.campaign.mailboxId, replacement.id);
  assert.equal(changed.body.campaign.name, f.campaign.name);
  assert.deepEqual(changed.body.campaign.steps, f.campaign.steps);
  assert.equal(changed.body.campaign.prospectCount, 5);
  assert.equal(changed.body.mailbox.status, "connected");
  assert.equal(changed.body.mailbox.grantId, undefined);
  await f.agent.post("/api/campaigns/" + f.campaign.id + "/activate")
    .send({ revision: changed.body.campaign.revision, mode: "dry_run", controlledAddressesConfirmed: true }).expect(200);
  assert.equal(f.store.jobs.size, 5);
  assert.ok([...f.store.jobs.values()].every(job => job.grantId === "replacement-grant"));
});

test("mailbox changes require authentication, a current draft revision and a connected target", async () => {
  const f = await sendingFixture();
  const path = "/api/campaigns/" + f.campaign.id + "/mailbox";
  await request(f.app).post(path).send({ mailboxId: f.mailbox.id, revision: f.campaign.revision }).expect(401);
  await f.agent.post(path).send({ mailboxId: f.mailbox.id, revision: "outdated-revision" }).expect(409);
  await f.mailboxes.setStatus(f.mailbox.id, f.mailbox.revision, "needs_reauth");
  await f.agent.post(path).send({ mailboxId: f.mailbox.id, revision: f.campaign.revision }).expect(409);
  assert.equal(f.campaigns.campaigns.get(f.campaign.id)!.revision, f.campaign.revision);
});

test("a mailbox cannot be reassigned after activation", async () => {
  const f = await sendingFixture(); await f.activate();
  const replacement = await f.mailboxes.saveConnected({ id: "another-grant", email: "other@controlled.test", provider: "google", grantStatus: "valid", blocked: false, scopes: ["email.send"] });
  await f.agent.post("/api/campaigns/" + f.campaign.id + "/mailbox")
    .send({ mailboxId: replacement.id, revision: f.campaigns.campaigns.get(f.campaign.id)!.revision }).expect(409);
  assert.ok([...f.store.jobs.values()].every(job => job.mailboxId === f.mailbox.id));
});
