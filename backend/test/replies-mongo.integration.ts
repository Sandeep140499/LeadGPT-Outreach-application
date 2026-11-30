import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import mongoose from "mongoose";
import { Campaign, Prospect, mongoCampaigns } from "../src/campaigns/store.js";
import { Mailbox, mongoMailboxes } from "../src/mailboxes/store.js";
import { MailboxQuota, MailboxLease, SendJob, mongoSending } from "../src/sending/store.js";
import { SendingEngine } from "../src/sending/engine.js";
import { InboundEvent } from "../src/replies/model.js";
import { mongoReplies } from "../src/replies/store.js";
import { ReplyProcessor } from "../src/replies/service.js";
import { normalizeMessage } from "../src/replies/message.js";
import type { Notification } from "../src/replies/types.js";

const databaseName = "leadgpt_reply_test_" + randomUUID().replaceAll("-", "");
before(async () => {
  await mongoose.connect(process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017", { dbName: databaseName, serverSelectionTimeoutMS: 5000 });
  await Promise.all([Campaign.init(), Prospect.init(), Mailbox.init(), SendJob.init(), MailboxQuota.init(), MailboxLease.init(), InboundEvent.init()]);
});
beforeEach(async () => { await Promise.all([Campaign.deleteMany({}), Prospect.deleteMany({}), Mailbox.deleteMany({}), SendJob.deleteMany({}), MailboxQuota.deleteMany({}), MailboxLease.deleteMany({}), InboundEvent.deleteMany({})]); });
after(async () => { if (mongoose.connection.db?.databaseName === databaseName) await mongoose.connection.db.dropDatabase(); await mongoose.disconnect(); });

async function fixture() {
  const mailbox = await mongoMailboxes.saveConnected({ id: "reply-fixture-grant", email: "sender@controlled.test", provider: "google", grantStatus: "valid", blocked: false, scopes: ["email.read", "email.send"] });
  const campaign = await mongoCampaigns.create({ name: "Reply integration", mailboxId: mailbox.id, steps: [
    { stepNumber: 1, delayMinutes: 0, subject: "Hi {{firstName}}", body: "First note\nSandeep" },
    { stepNumber: 2, delayMinutes: 5, subject: "Second note", body: "Second note\nSandeep" },
    { stepNumber: 3, delayMinutes: 5, subject: "Third note", body: "Third note\nSandeep" },
  ] });
  const fields = Array.from({ length: 5 }, (_, index) => ({ firstName: "Person" + index, lastName: "Test", email: "person" + index + "@controlled.test", company: "Company", title: "Engineer" }));
  await mongoCampaigns.importProspects(campaign.id, fields);
  let clock = new Date(); const now = () => new Date(clock); let sends = 0;
  const engine = new SendingEngine(mongoSending, { async send() { sends++; return { messageId: "outbound-" + sends, threadId: "thread-" + sends, rfcMessageId: "<outbound-" + sends + "@controlled.test>" }; } }, { dryRun: false, pollMs: 3000, maxAttempts: 3, dailyLimit: 20 }, now, () => {});
  await mongoSending.activate(campaign.id, campaign.revision, "live", mailbox, now());
  await engine.tick(); await mongoSending.reconcile(now(), 3);
  const sent = (await SendJob.findOne({ status: "sent" }))!;
  const prospect = (await Prospect.findById(sent.prospectId))!;
  const notification = (body = "Sounds good — can we do a quick call Thursday?", extra: Record<string, unknown> = {}): Notification => ({
    eventId: "notification-1", type: "message.created", message: normalizeMessage({
      id: "inbound-1", grant_id: mailbox.grantId, thread_id: sent.threadId,
      subject: "Re: Hi", from: [{ email: prospect.email, name: prospect.firstName }], to: [{ email: mailbox.email }], body,
      headers: [{ name: "In-Reply-To", value: sent.rfcMessageId }], ...extra,
    }, undefined, now()),
  });
  return { mailbox, campaign, prospect, sent, now, engine, sends: () => sends, notification, advance: (ms: number) => { clock = new Date(clock.getTime() + ms); } };
}

test("a matched reply stops immediately, classifies, persists in inbox and updates dashboard", async () => {
  const f = await fixture(); const replies = new ReplyProcessor(mongoReplies, null, f.now);
  assert.equal((await replies.accept(f.notification())).matched, true);
  assert.equal((await Prospect.findById(f.prospect.id))!.status, "replied");
  assert.equal((await SendJob.findOne({ prospectId: f.prospect.id, stepNumber: 2 }))!.status, "cancelled");
  await replies.tick();
  const inbox = await mongoReplies.inbox(1, 20); assert.equal(inbox.total, 1); assert.equal(inbox.replies[0]!.classification, "INTERESTED");
  const totals = await mongoReplies.dashboard(); assert.equal(totals.replies, 1); assert.equal(totals.interested, 1); assert.equal(totals.sent, 1);
});
test("concurrent duplicate and updated deliveries create one reply and no extra follow-up jobs", async () => {
  const f = await fixture(); const replies = new ReplyProcessor(mongoReplies, null, f.now);
  await Promise.all(Array.from({ length: 12 }, (_, index) => replies.accept({ ...f.notification(), eventId: "delivery-" + index, type: index % 2 ? "message.updated" : "message.created" })));
  await replies.tick(); await mongoSending.reconcile(f.now(), 3);
  assert.equal(await InboundEvent.countDocuments(), 1);
  assert.equal((await mongoReplies.inbox(1, 20)).total, 1);
  assert.equal(await SendJob.countDocuments({ prospectId: f.prospect.id }), 2);
  assert.equal((await InboundEvent.findOne())!.deliveryCount, 12);
});
test("automated and not-interested replies both stop the sequence", async () => {
  const f = await fixture(); const replies = new ReplyProcessor(mongoReplies, null, f.now);
  await replies.accept(f.notification("I am out of office until April 5th", { headers: [{ name: "In-Reply-To", value: f.sent.rfcMessageId }, { name: "Auto-Submitted", value: "auto-replied" }] }));
  await replies.tick(); assert.equal((await mongoReplies.inbox(1, 20)).replies[0]!.classification, "OOO_AUTOMATED");
  assert.equal((await Prospect.findById(f.prospect.id))!.status, "replied");
  const nextMessage = f.notification("Not interested, please remove me from your list.", { id: "inbound-2" });
  await replies.accept(nextMessage); await replies.tick();
  assert.equal((await InboundEvent.findOne({ providerMessageId: "inbound-2" }))!.classification, "NOT_INTERESTED");
});
test("classification failure falls back to OTHER after stopping the recipient", async () => {
  const f = await fixture();
  const replies = new ReplyProcessor(mongoReplies, null, f.now, () => { throw new Error("fixture classifier failure"); });
  await replies.accept(f.notification()); await replies.tick();
  assert.equal((await Prospect.findById(f.prospect.id))!.status, "replied");
  assert.equal((await InboundEvent.findOne())!.classification, "OTHER");
  assert.equal((await SendJob.findOne({ prospectId: f.prospect.id, stepNumber: 2 }))!.status, "cancelled");
});
test("unrelated messages, outgoing echoes and other grants cannot stop a campaign", async () => {
  const f = await fixture(); const replies = new ReplyProcessor(mongoReplies, null, f.now);
  await replies.accept(f.notification("Unrelated", { id: "unrelated", thread_id: "unknown-thread", headers: [] })); await replies.tick();
  await replies.accept(f.notification("Outgoing", { id: f.sent.messageId, from: [{ email: f.mailbox.email }] })); await replies.tick();
  await replies.accept(f.notification("Other grant", { id: "other-grant-message", grant_id: "not-our-grant" }));
  assert.equal((await Prospect.findById(f.prospect.id))!.status, "active");
  assert.equal((await mongoReplies.inbox(1, 20)).total, 0);
  assert.equal((await mongoReplies.status()).blocked, 0);
});
test("a crash after matching is repaired and the sending guard sees the stored reply before status repair", async () => {
  const f = await fixture();
  const intake = await mongoReplies.intake(f.notification(), f.now()); const match = await mongoReplies.match(intake.event.message);
  assert.equal(match.kind, "matched"); if (match.kind !== "matched") return;
  await mongoReplies.bind(intake.event.id, match.job, f.now());
  await SendJob.updateMany({ prospectId: { $ne: f.prospect._id } }, { $set: { dueAt: new Date("2027-01-01") } });
  f.advance(300001); await f.engine.tick(); assert.equal(f.sends(), 1);
  await mongoReplies.repairStops(f.now()); assert.equal((await Prospect.findById(f.prospect.id))!.status, "replied");
});
test("a reply to a later sent step cancels the remaining step", async () => {
  const f = await fixture();
  await SendJob.updateMany({ prospectId: { $ne: f.prospect._id } }, { $set: { dueAt: new Date("2027-01-01") } });
  f.advance(300001); await f.engine.tick(); await mongoSending.reconcile(f.now(), 3);
  const second = (await SendJob.findOne({ prospectId: f.prospect.id, stepNumber: 2 }))!;
  const replies = new ReplyProcessor(mongoReplies, null, f.now);
  await replies.accept(f.notification("Can we talk next Tuesday?", { thread_id: second.threadId, headers: [{ name: "In-Reply-To", value: second.rfcMessageId }] }));
  await replies.tick();
  assert.equal((await SendJob.findOne({ prospectId: f.prospect.id, stepNumber: 3 }))!.status, "cancelled");
});
test("truncated notifications are enriched before matching and classification", async () => {
  const f = await fixture(); const full = f.notification().message;
  const replies = new ReplyProcessor(mongoReplies, { async getMessage() { return full; } }, f.now);
  const truncated = { ...f.notification(), type: "message.created.truncated", message: { ...full, threadId: null, headers: [], bodyText: "", hasFullBody: false, truncated: true } };
  await replies.accept(truncated); assert.equal((await Prospect.findById(f.prospect.id))!.status, "active");
  await replies.tick(); assert.equal((await Prospect.findById(f.prospect.id))!.status, "replied");
  assert.equal((await mongoReplies.inbox(1, 20)).replies[0]!.classification, "INTERESTED");
});
test("ambiguous thread-only matches pause dispatch for review without assigning either campaign", async () => {
  const f = await fixture();
  const other = await mongoCampaigns.create({ name: "Another campaign", mailboxId: f.mailbox.id, steps: f.campaign.steps });
  await mongoCampaigns.importProspects(other.id, [{ firstName: "Other", lastName: "", email: f.prospect.email, company: "", title: "" }]);
  const otherProspect = (await Prospect.findOne({ campaignId: other.id }))!;
  await SendJob.create({ campaignId: other.id, prospectId: otherProspect.id, mailboxId: f.mailbox.id, mailboxEmail: f.mailbox.email, grantId: f.mailbox.grantId, mode: "live", stepNumber: 1, status: "sent", dueAt: f.now(), completedAt: f.now(), idempotencyKey: randomUUID(), messageId: "other-outgoing", threadId: f.sent.threadId, payload: { to: [{ email: f.prospect.email }] } });
  const replies = new ReplyProcessor(mongoReplies, null, f.now);
  await replies.accept(f.notification("Hi", { headers: [] })); await replies.tick();
  const event = (await InboundEvent.findOne())!; assert.equal(event.status, "review"); assert.equal(event.campaignId, null);
  assert.equal((await Prospect.findById(f.prospect.id))!.status, "active");
  assert.equal(await mongoReplies.dismissEvent(event.id, f.now()), true); assert.equal((await mongoReplies.status()).blocked, 0);
});
test("retrieval failures pause new sends, survive retries, and recover without losing the reply", async () => {
  const f = await fixture(); const full = f.notification().message; let unavailable = true;
  const replies = new ReplyProcessor(mongoReplies, { async getMessage() { if (unavailable) throw new Error("fixture temporary failure"); return full; } }, f.now);
  await replies.accept({ ...f.notification(), message: { ...full, threadId: null, headers: [], bodyText: "", hasFullBody: false, truncated: true } });
  await replies.tick(); assert.equal((await InboundEvent.findOne())!.status, "retry");
  await f.engine.tick(); assert.equal(f.sends(), 1);
  const event = (await InboundEvent.findOne())!; await InboundEvent.updateOne({ _id: event.id }, { $set: { attempts: 7, dueAt: f.now() } });
  await replies.tick(); assert.equal((await InboundEvent.findById(event.id))!.status, "failed");
  unavailable = false; await mongoReplies.retryEvent(event.id, f.now()); await replies.tick();
  assert.equal((await InboundEvent.findById(event.id))!.status, "done"); assert.equal((await Prospect.findById(f.prospect.id))!.status, "replied");
});
