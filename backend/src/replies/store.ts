import { createHash, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { Campaign, Prospect } from "../campaigns/store.js";
import { SendJob } from "../sending/store.js";
import { InboundEvent } from "./model.js";
import { canonicalEmail, referenceIds } from "./message.js";
import { matchReply } from "./match.js";
import type { Classification, EventStatus, IncomingEvent, IncomingMessage, MatchJob, ReplyStore } from "./types.js";

type EventDocument = mongoose.InferSchemaType<typeof InboundEvent.schema> & { _id: string; createdAt: Date; updatedAt: Date };
function record(value: EventDocument): IncomingEvent {
  return {
    id: value._id, eventId: value.eventId ?? "", type: value.eventType,
    message: value.message as IncomingMessage, status: value.status as EventStatus,
    attempts: value.attempts ?? 0, dueAt: value.dueAt, claimToken: value.claimToken ?? null,
    campaignId: value.campaignId?.toString() ?? null, prospectId: value.prospectId?.toString() ?? null,
    jobId: value.jobId?.toString() ?? null, classification: value.classification as Classification,
    blocksSending: value.blocksSending ?? false, lastError: value.lastError ?? null,
  };
}
const eventKey = (message: IncomingMessage) => createHash("sha256").update(message.grantId + "\0" + message.messageId).digest("hex");
const owned = (event: IncomingEvent) => ({ _id: event.id, claimToken: event.claimToken, status: "processing" as const });
const retentionDate = (now: Date) => new Date(now.getTime() + 7 * 86400000);

export const mongoReplies: ReplyStore = {
  async intake(notification, now) {
    const _id = eventKey(notification.message);
    const liveHistory = !!await SendJob.exists({ grantId: notification.message.grantId, mode: "live" });
    let duplicate = false;
    try {
      const result = await InboundEvent.updateOne({ _id }, { $setOnInsert: {
        grantId: notification.message.grantId, providerMessageId: notification.message.messageId,
        eventId: notification.eventId, eventType: notification.type, message: notification.message,
        status: liveHistory ? "pending" : "ignored", dueAt: now, blocksSending: liveHistory,
        expiresAt: liveHistory ? null : retentionDate(now),
        lastError: liveHistory ? null : "No live campaign send belongs to this mailbox",
      }, $inc: { deliveryCount: 1 }, $set: { lastReceivedAt: now } }, { upsert: true });
      duplicate = !result.upsertedCount;
    } catch (error) {
      if (!error || typeof error !== "object" || !("code" in error) || error.code !== 11000) throw error;
      duplicate = true;
      await InboundEvent.updateOne({ _id }, { $inc: { deliveryCount: 1 }, $set: { lastReceivedAt: now } });
    }
    const value = await InboundEvent.findById(_id);
    if (!value) throw new Error("Webhook notification could not be stored");
    return { event: record(value), duplicate };
  },
  async match(message) {
    const refs = referenceIds(message);
    const ids = [...refs.direct, ...refs.references].slice(0, 64).flatMap(value => [value, "<" + value + ">"]);
    const alternatives: Record<string, unknown>[] = [{ messageId: message.messageId }];
    if (message.threadId) alternatives.push({ threadId: message.threadId });
    if (message.replyToMessageId) alternatives.push({ messageId: message.replyToMessageId });
    if (ids.length) alternatives.push({ rfcMessageId: { $in: ids } });
    const [values, uncertain] = await Promise.all([
      SendJob.find({ grantId: message.grantId, mode: "live", $or: alternatives }).limit(201),
      SendJob.find({ grantId: message.grantId, mode: "live", $or: [
        { status: "sending" }, { uncertain: true, status: { $in: ["queued", "claimed", "unknown"] } },
      ] }).select("payload prospectId"),
    ]);
    if (values.length > 200) return { kind: "ambiguous", reason: "Too many campaign associations in this thread; manual review required" };
    const prospects = await Prospect.find({ _id: { $in: [...values, ...uncertain].map(value => value.prospectId) } }).select("email");
    const emails = new Map(prospects.map(value => [value.id, value.email]));
    const recipient = (value: { payload?: unknown; prospectId: mongoose.Types.ObjectId }) => {
      const payload = value.payload as { to?: Array<{ email?: string }> } | null;
      return payload?.to?.[0]?.email ?? emails.get(value.prospectId.toString()) ?? "";
    };
    const senders = new Set(message.from.map(value => canonicalEmail(value.email)));
    const inFlight = uncertain.some(value => senders.has(canonicalEmail(recipient(value))));
    const jobs: MatchJob[] = values.map(value => ({
      id: value.id, campaignId: value.campaignId.toString(), prospectId: value.prospectId.toString(),
      mailboxId: value.mailboxId.toString(), mailboxEmail: value.mailboxEmail, recipient: recipient(value),
      messageId: value.messageId ?? null, threadId: value.threadId ?? null,
      rfcMessageId: value.rfcMessageId ?? null, completedAt: value.completedAt ?? null,
    }));
    return matchReply(message, jobs, inFlight);
  },
  async bind(id, job, now) {
    await InboundEvent.updateOne({ _id: id, campaignId: null }, { $set: {
      campaignId: job.campaignId, prospectId: job.prospectId, jobId: job.id,
      mailboxEmail: job.mailboxEmail, matchedAt: now, stopAppliedAt: null,
      classification: "OTHER", expiresAt: null,
    } });
    await InboundEvent.updateOne({ _id: id, campaignId: { $ne: null }, status: "ignored" }, { $set: { status: "pending", dueAt: now, expiresAt: null } });
    const value = await InboundEvent.findById(id);
    if (!value) throw new Error("Stored reply notification is unavailable");
    return record(value);
  },
  async applyStop(id, now) {
    const event = await InboundEvent.findById(id);
    if (!event?.campaignId || !event.prospectId) return;
    await Prospect.updateOne({ _id: event.prospectId, campaignId: event.campaignId }, { $set: { status: "replied" } });
    await SendJob.updateMany({ campaignId: event.campaignId, prospectId: event.prospectId, status: { $in: ["queued", "claimed"] } }, { $set: {
      status: "cancelled", claimToken: null, leaseUntil: null, lastError: "Matched inbound reply; remaining sequence stopped",
    } });
    await InboundEvent.updateOne({ _id: id }, { $set: { stopAppliedAt: now, blocksSending: false } });
  },
  async updateContent(event, message, classification) { await InboundEvent.updateOne(owned(event), { $set: { message, classification } }); },
  async repairStops(now) {
    const rows = await InboundEvent.find({ campaignId: { $ne: null }, stopAppliedAt: null }).select("_id").limit(100);
    for (const row of rows) await this.applyStop(row.id, now);
  },
  async claim(now) {
    const value = await InboundEvent.findOneAndUpdate({ $or: [
      { status: { $in: ["pending", "retry"] }, dueAt: { $lte: now } },
      { status: "processing", leaseUntil: { $lte: now } },
    ] }, { $set: { status: "processing", claimToken: randomUUID(), leaseUntil: new Date(now.getTime() + 60000) }, $inc: { attempts: 1 } }, { returnDocument: "after", sort: { dueAt: 1, _id: 1 } });
    return value ? record(value) : null;
  },
  async finish(event, status, reason, blocksSending, now) {
    const values = {
      status, lastError: reason, blocksSending, claimToken: null, leaseUntil: null,
      expiresAt: status === "ignored" ? retentionDate(now) : null,
    };
    if (blocksSending || status === "ignored") {
      await InboundEvent.updateOne({ ...owned(event), campaignId: null }, { $set: values });
      await InboundEvent.updateOne({ ...owned(event), campaignId: { $ne: null } }, { $set: { ...values, status: status === "ignored" ? "done" : status, blocksSending: false, expiresAt: null } });
    } else await InboundEvent.updateOne(owned(event), { $set: values });
  },
  async reschedule(event, dueAt, reason) {
    await InboundEvent.updateOne(owned(event), { $set: { status: "retry", dueAt, lastError: reason, claimToken: null, leaseUntil: null } });
  },
  async inbox(page, limit) {
    const filter = { campaignId: { $ne: null } };
    const [rows, total] = await Promise.all([
      InboundEvent.find(filter).sort({ matchedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
      InboundEvent.countDocuments(filter),
    ]);
    const campaigns = await Campaign.find({ _id: { $in: rows.map(row => row.campaignId) } }).select("name");
    const names = new Map(campaigns.map(row => [row.id, row.name]));
    return { total, replies: rows.map(row => {
      const message = row.message as IncomingMessage;
      return { id: row.id, campaignId: row.campaignId!.toString(), prospectId: row.prospectId!.toString(),
        campaignName: names.get(row.campaignId!.toString()) ?? "Campaign", mailboxEmail: row.mailboxEmail ?? "",
        sender: message.from[0]?.email ?? "", senderName: message.from[0]?.name ?? "",
        subject: message.subject, bodyText: message.bodyText, classification: row.classification as Classification,
        receivedAt: new Date(message.receivedAt).toISOString(),
      };
    }) };
  },
  async status() {
    const [pending, needsReview, blocked, lastReceived, lastMatched, rows] = await Promise.all([
      InboundEvent.countDocuments({ status: { $in: ["pending", "processing", "retry"] } }),
      InboundEvent.countDocuments({ status: { $in: ["review", "failed"] } }),
      InboundEvent.countDocuments({ blocksSending: true }),
      InboundEvent.findOne().sort({ lastReceivedAt: -1 }).select("lastReceivedAt"),
      InboundEvent.findOne({ campaignId: { $ne: null } }).sort({ matchedAt: -1 }).select("matchedAt"),
      InboundEvent.find({ status: { $in: ["review", "failed", "retry"] } }).sort({ updatedAt: -1 }).limit(10),
    ]);
    return { pending, needsReview, blocked, lastReceivedAt: lastReceived?.lastReceivedAt.toISOString() ?? null,
      lastMatchedAt: lastMatched?.matchedAt?.toISOString() ?? null,
      events: rows.map(row => ({ id: row.id, status: row.status as EventStatus, subject: (row.message as IncomingMessage).subject, lastError: row.lastError ?? null, blocksSending: row.blocksSending ?? false, matched: !!row.campaignId, updatedAt: row.updatedAt.toISOString() })),
    };
  },
  async dashboard() {
    const [prospects, sent, replies, interested, failed, activeCampaigns, simulated, unconfirmed] = await Promise.all([
      Prospect.countDocuments(), SendJob.countDocuments({ mode: "live", status: "sent" }),
      InboundEvent.countDocuments({ campaignId: { $ne: null } }),
      InboundEvent.countDocuments({ campaignId: { $ne: null }, classification: "INTERESTED" }),
      SendJob.countDocuments({ mode: "live", status: "failed" }),
      Campaign.countDocuments({ status: { $in: ["active", "activating"] } }),
      SendJob.countDocuments({ status: "simulated" }), SendJob.countDocuments({ mode: "live", status: "unknown" }),
    ]);
    return { prospects, sent, replies, interested, failed, activeCampaigns, simulated, unconfirmed };
  },
  async retryEvent(id, now) {
    const result = await InboundEvent.updateOne({ _id: id, status: { $in: ["failed", "review", "retry"] } }, { $set: { status: "pending", dueAt: now, attempts: 0, claimToken: null, leaseUntil: null, lastError: null } });
    return result.matchedCount === 1;
  },
  async dismissEvent(id, now) {
    const result = await InboundEvent.updateOne({ _id: id, campaignId: null, status: { $in: ["review", "failed", "retry"] } }, { $set: { status: "ignored", blocksSending: false, claimToken: null, leaseUntil: null, expiresAt: retentionDate(now), lastError: "Operator marked this notification as unrelated" } });
    return result.matchedCount === 1;
  },
};
