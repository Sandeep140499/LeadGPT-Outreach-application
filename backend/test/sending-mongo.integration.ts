import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import mongoose from "mongoose";
import { Campaign, Prospect, mongoCampaigns } from "../src/campaigns/store.js";
import { Mailbox, mongoMailboxes } from "../src/mailboxes/store.js";
import { MailboxLease, MailboxQuota, SendJob, WorkerHeartbeat, mongoSending } from "../src/sending/store.js";
import { SendingEngine } from "../src/sending/engine.js";
import { LEASE_MS, SAFE_REPLAY_MS, utcDay, type SendJob as JobRecord } from "../src/sending/types.js";

// Every run creates its own database. It never clears the application's database.
const databaseName = "leadgpt_worker_test_" + randomUUID().replaceAll("-", "");
before(async () => {
  await mongoose.connect(process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017", { dbName: databaseName, serverSelectionTimeoutMS: 5000 });
  await Promise.all([Campaign.init(), Prospect.init(), Mailbox.init(), SendJob.init(), MailboxQuota.init(), MailboxLease.init(), WorkerHeartbeat.init()]);
});
beforeEach(async () => {
  await Promise.all([Campaign.deleteMany({}), Prospect.deleteMany({}), Mailbox.deleteMany({}), SendJob.deleteMany({}), MailboxQuota.deleteMany({}), MailboxLease.deleteMany({}), WorkerHeartbeat.deleteMany({})]);
});
after(async () => {
  if (mongoose.connection.db?.databaseName === databaseName) await mongoose.connection.db.dropDatabase();
  await mongoose.disconnect();
});

async function fixture(mode: "dry_run" | "live" = "dry_run", activate = true) {
  const mailbox = await mongoMailboxes.saveConnected({ id: "fixture-grant", email: "sender@controlled.test", provider: "google", grantStatus: "valid", blocked: false, scopes: ["email.send"] });
  const campaign = await mongoCampaigns.create({ name: "Mongo worker integration", mailboxId: mailbox.id, steps: [
    { stepNumber: 1, delayMinutes: 0, subject: "Hello {{firstName}}", body: "Hello {{company}}\nSandeep" },
    { stepNumber: 2, delayMinutes: 5, subject: "Checking back {{firstName}}", body: "Follow-up\nSandeep" },
  ] });
  const rows = Array.from({ length: 5 }, (_, index) => ({ firstName: "Person" + index, lastName: "Test", email: "person" + index + "@controlled.test", company: "Company", title: "Engineer" }));
  await mongoCampaigns.importProspects(campaign.id, rows);
  const now = new Date("2026-11-30T09:00:00Z");
  if (activate) await mongoSending.activate(campaign.id, campaign.revision, mode, mailbox, now);
  return { mailbox, campaign, rows, now };
}

test("concurrent Mongo CSV imports preserve one row per campaign/email", async () => {
  const f = await fixture("dry_run", false);
  await Prospect.deleteMany({ campaignId: f.campaign.id });
  const results = await Promise.all(Array.from({ length: 12 }, () => mongoCampaigns.importProspects(f.campaign.id, f.rows)));
  assert.equal(await Prospect.countDocuments({ campaignId: f.campaign.id }), 5);
  assert.equal(results.reduce((sum, inserted) => sum + inserted.size, 0), 5);
});

test("an expired claimant cannot release quota adopted by a newer claim", async () => {
  const f = await fixture("live");
  const old = (await mongoSending.claim(f.now, true))!;
  await mongoSending.reserveQuota(old, utcDay(f.now), 20);
  await SendJob.updateMany({ _id: { $ne: old.id } }, { $set: { dueAt: new Date("2027-01-01") } });
  const later = new Date(f.now.getTime() + LEASE_MS + 1);
  await mongoSending.reconcile(later, 3);
  const current = (await mongoSending.claim(later, true))!;
  assert.equal(current.id, old.id); assert.ok(current.claimVersion > old.claimVersion);
  assert.equal(await mongoSending.reserveQuota(current, utcDay(later), 20), true);
  await mongoSending.releaseQuota(old, utcDay(later));
  assert.equal((await MailboxQuota.findOne())!.count, 1);
  assert.equal(await mongoSending.reserveQuota(old, utcDay(later), 20), false);
  await mongoSending.releaseQuota(current, utcDay(later));
  assert.equal((await MailboxQuota.findOne())!.count, 0);
});

test("provider timestamps survive a repeated acknowledgment and set the follow-up delay", async () => {
  const f = await fixture("live"); let job = (await mongoSending.claim(f.now, true))!;
  job = (await mongoSending.prepare(job, { to: [{ name: "Person", email: "person@controlled.test" }], subject: "Hello", body: "Test" }))!;
  job = (await mongoSending.begin(job, f.now))!;
  const sentAt = new Date(f.now.getTime() - 120000);
  await mongoSending.complete(job, { messageId: "with-time", threadId: "with-time-thread", sentAt }, f.now);
  await mongoSending.complete(job, { messageId: "with-time", threadId: "with-time-thread", sentAt: f.now }, new Date(f.now.getTime() + 60000));
  await mongoSending.reconcile(f.now, 3);
  assert.equal((await SendJob.findById(job.id))!.completedAt!.getTime(), sentAt.getTime());
  assert.equal((await SendJob.findOne({ prospectId: job.prospectId, stepNumber: 2 }))!.dueAt.getTime(), sentAt.getTime() + 300000);
});

test("Mongo unique indexes prevent duplicate imports and simultaneous activation schedules once", async () => {
  const f = await fixture();
  await Promise.all(Array.from({ length: 8 }, () => mongoSending.activate(f.campaign.id, f.campaign.revision, "dry_run", f.mailbox, f.now)));
  assert.equal(await SendJob.countDocuments(), 5);
  assert.equal(await Prospect.countDocuments(), 5);
  assert.ok((await mongoCampaigns.list())[0]!.mode === "dry_run");
  await assert.rejects(mongoCampaigns.importProspects(f.campaign.id, f.rows), /no longer a draft/);
});

test("Mongo findOneAndUpdate claims remain unique under twenty competing claimers", async () => {
  const f = await fixture();
  const claimed = (await Promise.all(Array.from({ length: 20 }, () => mongoSending.claim(f.now, false)))).filter((value): value is JobRecord => value !== null);
  assert.equal(claimed.length, 5);
  assert.equal(new Set(claimed.map(value => value.id)).size, 5);
  assert.ok(claimed.every(value => value.status === "claimed" && value.claimToken));
});

test("Mongo quota reservations are atomic and idempotent for concurrent requests", async () => {
  const f = await fixture("live");
  const jobs = (await Promise.all(Array.from({ length: 5 }, () => mongoSending.claim(f.now, true)))).filter((value): value is JobRecord => !!value);
  const results = await Promise.all(jobs.map(job => mongoSending.reserveQuota(job, utcDay(f.now), 2)));
  assert.equal(results.filter(Boolean).length, 2);
  const winner = jobs[results.findIndex(Boolean)]!;
  assert.ok((await Promise.all(Array.from({ length: 20 }, () => mongoSending.reserveQuota(winner, utcDay(f.now), 2)))).every(Boolean));
  const quota = await MailboxQuota.findOne(); assert.equal(quota!.count, 2); assert.equal(quota!.keys.length, 2);
});

test("mailbox leases serialize sends and an expired owner cannot release a newer lock", async () => {
  const f = await fixture();
  const first = await mongoSending.acquireMailbox(f.mailbox.email, "owner-a", f.now);
  const second = await mongoSending.acquireMailbox(f.mailbox.email.toUpperCase(), "owner-b", f.now);
  assert.equal(first, true); assert.equal(second, false);
  assert.equal(await mongoSending.acquireMailbox(f.mailbox.email, "owner-b", new Date(f.now.getTime() + LEASE_MS + 1)), true);
  await mongoSending.releaseMailbox(f.mailbox.email, "owner-a");
  assert.equal((await MailboxLease.findOne())!.token, "owner-b");
});

test("Mongo stores provider IDs and repairs progress/next-job scheduling exactly once", async () => {
  const f = await fixture("live");
  let job = (await mongoSending.claim(f.now, true))!;
  job = (await mongoSending.prepare(job, { to: [{ name: "Person", email: "person@controlled.test" }], subject: "Hello", body: "<div>Test</div>" }))!;
  job = (await mongoSending.begin(job, f.now))!;
  await mongoSending.complete(job, { messageId: "message-1", threadId: "thread-1", rfcMessageId: "<rfc-message-1>", requestId: "request-1" }, f.now);
  await Promise.all([mongoSending.reconcile(f.now, 3), mongoSending.reconcile(f.now, 3)]);
  const saved = await SendJob.findById(job.id); assert.equal(saved!.rfcMessageId, "<rfc-message-1>");
  const next = await SendJob.find({ prospectId: job.prospectId, stepNumber: 2 });
  assert.equal(next.length, 1); assert.equal(next[0]!.dueAt.toISOString(), "2026-11-30T09:05:00.000Z");
  assert.equal((await Prospect.findById(job.prospectId))!.currentStep, 1);
});

test("expired dispatches preserve their payload/key and expired safe windows become unknown", async () => {
  const f = await fixture("live");
  let job = (await mongoSending.claim(f.now, true))!;
  const payload = { to: [{ name: "Person", email: "person@controlled.test" }], subject: "Hello", body: "<div>Test</div>" };
  job = (await mongoSending.prepare(job, payload))!; job = (await mongoSending.begin(job, f.now))!;
  const recoverAt = new Date(f.now.getTime() + LEASE_MS + 1);
  await mongoSending.reconcile(recoverAt, 3);
  const saved = await SendJob.findById(job.id);
  assert.equal(saved!.status, "queued"); assert.equal(saved!.uncertain, true);
  assert.equal(saved!.idempotencyKey, job.idempotencyKey); assert.deepEqual(saved!.payload, payload);
  await SendJob.updateOne({ _id: job.id }, { $set: { status: "sending", claimToken: "abandoned", leaseUntil: f.now } });
  await mongoSending.reconcile(new Date(f.now.getTime() + SAFE_REPLAY_MS + 1), 3);
  assert.equal((await SendJob.findById(job.id))!.status, "unknown");
});

test("a real acknowledgment after a lease change remains in history after campaign stop", async () => {
  const f = await fixture("live");
  let job = (await mongoSending.claim(f.now, true))!;
  job = (await mongoSending.prepare(job, { to: [{ name: "Person", email: "person@controlled.test" }], subject: "Hello", body: "<div>Test</div>" }))!;
  job = (await mongoSending.begin(job, f.now))!;
  await SendJob.updateOne({ _id: job.id }, { $set: { claimToken: "replacement-owner" } });
  await mongoSending.stop(f.campaign.id, f.now);
  await mongoSending.complete(job, { messageId: "late-ack", threadId: "late-thread" }, f.now);
  await mongoSending.reconcile(f.now, 3);
  assert.equal((await SendJob.findById(job.id))!.status, "sent");
  assert.equal((await Prospect.findById(job.prospectId))!.status, "cancelled");
  assert.equal((await Prospect.findById(job.prospectId))!.currentStep, 1);
  assert.equal(await SendJob.countDocuments({ stepNumber: 2 }), 0);
});

test("the actual Mongo engine honors a reply committed just before provider dispatch", async () => {
  const f = await fixture("live"); let sends = 0;
  const store = { ...mongoSending, async begin(...args: Parameters<typeof mongoSending.begin>) {
    const result = await mongoSending.begin(...args);
    await Prospect.updateOne({ _id: args[0].prospectId }, { $set: { status: "replied" } });
    return result;
  } };
  const engine = new SendingEngine(store, { async send() { sends++; return { messageId: "unexpected", threadId: "unexpected" }; } }, { dryRun: false, pollMs: 3000, maxAttempts: 3, dailyLimit: 20 }, () => f.now, () => {});
  await engine.tick(); assert.equal(sends, 0);
  assert.equal((await SendJob.findOne({ status: "cancelled" }))!.attempts, 0);
  assert.equal((await MailboxQuota.findOne())!.count, 0);
});
