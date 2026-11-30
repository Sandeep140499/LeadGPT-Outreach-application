import { createHash, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { InboundEvent } from "../replies/model.js";
import { Campaign, Prospect, mongoCampaigns, prospectRecord } from "../campaigns/store.js";
import { mongoMailboxes } from "../mailboxes/store.js";
import {
  JOB_STATUSES, LEASE_MS, SAFE_REPLAY_MS, nextUtcDay, utcDay,
  type SendJob as JobRecord, type SendingStore, type SendPayload, type JobStatus,
} from "./types.js";

const jobSchema = new mongoose.Schema({
  campaignId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "Campaign" },
  prospectId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "Prospect" },
  mailboxId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "Mailbox" },
  mailboxEmail: { type: String, required: true }, grantId: { type: String, required: true },
  mode: { type: String, enum: ["dry_run", "live"], required: true },
  stepNumber: { type: Number, required: true },
  status: { type: String, enum: JOB_STATUSES, required: true, default: "queued" },
  dueAt: { type: Date, required: true }, attempts: { type: Number, required: true, default: 0 },
  claimToken: { type: String, default: null }, leaseUntil: { type: Date, default: null },
  claimVersion: { type: Number, required: true, default: 0 },
  idempotencyKey: { type: String, required: true }, keyStartedAt: { type: Date, default: null },
  uncertain: { type: Boolean, required: true, default: false },
  payload: { type: mongoose.Schema.Types.Mixed, default: null },
  completedAt: { type: Date, default: null }, reconciledAt: { type: Date, default: null },
  messageId: { type: String, default: null }, threadId: { type: String, default: null },
  rfcMessageId: { type: String, default: null }, providerRequestId: { type: String, default: null },
  lastError: { type: String, default: null },
}, { timestamps: true, versionKey: false });
jobSchema.index({ campaignId: 1, prospectId: 1, stepNumber: 1 }, { unique: true });
jobSchema.index({ status: 1, mode: 1, dueAt: 1 });
jobSchema.index({ status: 1, leaseUntil: 1 });
jobSchema.index({ status: 1, reconciledAt: 1 });
jobSchema.index({ grantId: 1, threadId: 1 });
jobSchema.index({ grantId: 1, messageId: 1 });
jobSchema.index({ grantId: 1, rfcMessageId: 1 });
export const SendJob = mongoose.model("SendJob", jobSchema);

const quotaSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  count: { type: Number, required: true, default: 0 },
  keys: { type: [String], required: true, default: [] },
  owners: { type: Map, of: Number, default: {} },
}, { versionKey: false });
export const MailboxQuota = mongoose.model("MailboxQuota", quotaSchema);
const leaseSchema = new mongoose.Schema({
  _id: { type: String, required: true }, token: { type: String, default: null },
  until: { type: Date, required: true, default: () => new Date(0) },
}, { versionKey: false });
export const MailboxLease = mongoose.model("MailboxLease", leaseSchema);
const heartbeatSchema = new mongoose.Schema({
  _id: { type: String, required: true }, dryRun: { type: Boolean, required: true },
  lastSeenAt: { type: Date, required: true }, expiresAt: { type: Date, required: true },
}, { versionKey: false });
heartbeatSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const WorkerHeartbeat = mongoose.model("WorkerHeartbeat", heartbeatSchema);

type StoredJob = mongoose.InferSchemaType<typeof jobSchema> & { _id: mongoose.Types.ObjectId };
function record(value: StoredJob): JobRecord {
  return {
    id: value._id.toString(), campaignId: value.campaignId.toString(), prospectId: value.prospectId.toString(),
    mailboxId: value.mailboxId.toString(), mailboxEmail: value.mailboxEmail, grantId: value.grantId,
    mode: value.mode as JobRecord["mode"], stepNumber: value.stepNumber, status: value.status as JobStatus,
    dueAt: value.dueAt, attempts: value.attempts, claimToken: value.claimToken ?? null,
    leaseUntil: value.leaseUntil ?? null, claimVersion: value.claimVersion, idempotencyKey: value.idempotencyKey,
    keyStartedAt: value.keyStartedAt ?? null, uncertain: value.uncertain,
    payload: value.payload as SendPayload | null, completedAt: value.completedAt ?? null,
    messageId: value.messageId ?? null, threadId: value.threadId ?? null, lastError: value.lastError ?? null,
  };
}
const owned = (job: JobRecord) => ({ _id: job.id, claimToken: job.claimToken, status: { $in: ["claimed", "sending"] as JobStatus[] } });
const mailboxKey = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
const quotaKey = (job: Pick<JobRecord, "mailboxEmail" | "mode">, day: string) => job.mode + ":" + mailboxKey(job.mailboxEmail) + ":" + day;
function duplicateOnly(error: unknown) {
  if (!error || typeof error !== "object") return false;
  if ("code" in error && error.code === 11000 && !("writeErrors" in error)) return true;
  const bulk = error as { writeErrors?: Array<{ code?: number }>; result?: { getWriteConcernError?: () => unknown } };
  return !!bulk.writeErrors?.length && bulk.writeErrors.every(value => value.code === 11000) && !bulk.result?.getWriteConcernError?.();
}

async function ensureJob(campaign: { _id: mongoose.Types.ObjectId; mailboxId: mongoose.Types.ObjectId; mode?: string | null; activationGrantId?: string | null; activationMailboxEmail?: string | null }, prospectId: mongoose.Types.ObjectId, stepNumber: number, dueAt: Date) {
  try {
    await SendJob.updateOne({ campaignId: campaign._id, prospectId, stepNumber }, { $setOnInsert: {
      campaignId: campaign._id, prospectId, stepNumber, mailboxId: campaign.mailboxId,
      mailboxEmail: campaign.activationMailboxEmail, grantId: campaign.activationGrantId, mode: campaign.mode,
      status: "queued", dueAt, attempts: 0, idempotencyKey: randomUUID(), uncertain: false,
    } }, { upsert: true });
  } catch (error) { if (!duplicateOnly(error)) throw error; }
}

async function enrollPending(campaignId: string, now: Date) {
  const campaign = await Campaign.findById(campaignId);
  if (!campaign || !["activating", "active", "completed"].includes(campaign.status) || !campaign.mode ||
    !campaign.activationGrantId || !campaign.activationMailboxEmail) return;
  const pending = await Prospect.find({ campaignId, status: "pending" }).select("_id").limit(500);
  if (pending.length) {
    const active = await Campaign.updateOne({ _id: campaignId, status: { $in: ["activating", "active", "completed"] } }, { $set: { status: "active" } });
    if (!active.matchedCount) return;
    const operations = pending.map(prospect => ({ updateOne: {
      filter: { campaignId: campaign._id, prospectId: prospect._id, stepNumber: 1 },
      update: { $setOnInsert: {
        campaignId: campaign._id, prospectId: prospect._id, mailboxId: campaign.mailboxId,
        mailboxEmail: campaign.activationMailboxEmail, grantId: campaign.activationGrantId,
        mode: campaign.mode, stepNumber: 1, status: "queued", dueAt: campaign.activatedAt ?? now,
        attempts: 0, idempotencyKey: randomUUID(), uncertain: false,
      } }, upsert: true,
    } }));
    try { await SendJob.bulkWrite(operations, { ordered: false }); }
    catch (error) { if (!duplicateOnly(error)) throw error; }
    await Prospect.updateMany({ _id: { $in: pending.map(value => value._id) }, status: "pending" }, { $set: { status: "active" } });
  }
  await Campaign.updateOne({ _id: campaignId, status: "activating" }, { $set: { status: "active" } });
}

export const mongoSending: SendingStore = {
  async activate(id, revision, mode, mailbox, now) {
    const started = await Campaign.findOneAndUpdate({ _id: id, status: "draft", revision }, { $set: {
      status: "activating", mode, revision: randomUUID(), activatedAt: now,
      activationGrantId: mailbox.grantId, activationMailboxEmail: mailbox.email.toLowerCase(),
    } }, { returnDocument: "after" });
    if (!started) {
      const current = await mongoCampaigns.find(id);
      return current && current.mode === mode && ["activating", "active", "completed"].includes(current.status) ? current : null;
    }
    // A crash partway through this operation is repaired by worker reconciliation.
    await enrollPending(id, now);
    return mongoCampaigns.find(id);
  },
  async stop(id, now) {
    await Campaign.updateOne({ _id: id, status: { $in: ["activating", "active", "completed"] } }, { $set: { status: "cancelled", revision: randomUUID() } });
    const campaign = await mongoCampaigns.find(id);
    if (campaign?.status === "cancelled") {
      await SendJob.updateMany({ campaignId: id, status: { $in: ["queued", "claimed"] } }, { $set: { status: "cancelled", claimToken: null, leaseUntil: null, lastError: "Campaign stopped by operator", reconciledAt: now } });
      await Prospect.updateMany({ campaignId: id, status: { $in: ["pending", "active"] } }, { $set: { status: "cancelled" } });
    }
    return campaign;
  },
  async reconcile(now, maxAttempts) {
    await SendJob.updateMany({ status: "claimed", leaseUntil: { $lte: now } }, { $set: { status: "queued", dueAt: now, claimToken: null, leaseUntil: null, lastError: "Recovered an expired claim before dispatch" } });
    const stale = await SendJob.find({ status: "sending", leaseUntil: { $lte: now } }).limit(100);
    for (const value of stale) {
      const job = record(value);
      const safe = job.keyStartedAt && now.getTime() - job.keyStartedAt.getTime() < SAFE_REPLAY_MS && job.attempts < maxAttempts;
      await this.failure(job, { status: safe ? "queued" : "unknown", dueAt: now, uncertain: true, rotateKey: false,
        error: safe ? "Recovering an unconfirmed send with the same provider key" : "Unconfirmed send exceeded safe replay window or attempt limit; inspect Sent Items" });
    }
    const activations = await Campaign.find({ status: "activating" }).select("_id");
    const lateImports = await Prospect.distinct("campaignId", { status: "pending" });
    const ids = new Set([...activations.map(value => value.id), ...lateImports.map(value => value.toString())]);
    for (const id of ids) await enrollPending(id, now);

    const finished = await SendJob.find({ status: { $in: ["sent", "simulated", "failed", "unknown"] }, reconciledAt: null }).sort({ completedAt: 1, _id: 1 }).limit(200);
    for (const job of finished) {
      const campaign = await Campaign.findById(job.campaignId);
      if (!campaign) continue;
      const success = job.status === "sent" || job.status === "simulated";
      if (success) {
        const progress = job.mode === "dry_run" ? "simulatedStep" : "currentStep";
        await Prospect.updateOne({ _id: job.prospectId, campaignId: job.campaignId }, { $max: { [progress]: job.stepNumber } });
        if (job.stepNumber >= campaign.steps.length) {
          await Prospect.updateOne({ _id: job.prospectId, status: { $in: ["pending", "active"] } }, { $set: { status: "completed" } });
        } else {
          const prospect = await Prospect.findOne({ _id: job.prospectId, status: { $in: ["pending", "active"] } });
          if (prospect && ["activating", "active"].includes(campaign.status)) {
            const next = campaign.steps.find(step => step.stepNumber === job.stepNumber + 1);
            if (next && job.completedAt) await ensureJob(campaign, prospect._id, next.stepNumber, new Date(job.completedAt.getTime() + next.delayMinutes * 60000));
          }
        }
      } else {
        await Prospect.updateOne({ _id: job.prospectId, status: { $in: ["pending", "active"] } }, { $set: { status: "failed" } });
      }
      await SendJob.updateOne({ _id: job._id, status: job.status, reconciledAt: null }, { $set: { reconciledAt: now } });
    }
    const active = await Campaign.find({ status: "active" }).select("_id");
    for (const campaign of active) {
      const [remaining, working] = await Promise.all([
        Prospect.countDocuments({ campaignId: campaign._id, status: { $in: ["pending", "active"] } }),
        SendJob.countDocuments({ campaignId: campaign._id, status: { $in: ["queued", "claimed", "sending"] } }),
      ]);
      if (!remaining && !working) await Campaign.updateOne({ _id: campaign._id, status: "active" }, { $set: { status: "completed" } });
    }
  },
  async claim(now, allowLive) {
    const value = await SendJob.findOneAndUpdate({ status: "queued", dueAt: { $lte: now }, mode: { $in: allowLive ? ["dry_run", "live"] : ["dry_run"] } }, { $set: {
      status: "claimed", claimToken: randomUUID(), leaseUntil: new Date(now.getTime() + LEASE_MS),
    }, $inc: { claimVersion: 1 } }, { returnDocument: "after", sort: { dueAt: 1, _id: 1 } });
    return value ? record(value) : null;
  },
  async context(job) {
    const [campaign, prospect, mailbox, stillOwned, reply, pending] = await Promise.all([
      mongoCampaigns.find(job.campaignId), Prospect.findOne({ _id: job.prospectId, campaignId: job.campaignId }), mongoMailboxes.find(job.mailboxId),
      SendJob.exists(owned(job)),
      InboundEvent.exists({ campaignId: job.campaignId, prospectId: job.prospectId }),
      job.mode === "live" ? InboundEvent.exists({ grantId: job.grantId, blocksSending: true }) : Promise.resolve(null),
    ]);
    return campaign && prospect && mailbox && stillOwned ? { campaign, prospect: { ...prospectRecord(prospect), ...(reply ? { status: "replied" as const } : {}) }, mailbox, pendingReply: !!pending } : null;
  },
  async acquireMailbox(email, token, now) {
    const _id = mailboxKey(email);
    try { await MailboxLease.updateOne({ _id }, { $setOnInsert: { until: new Date(0), token: null } }, { upsert: true }); }
    catch (error) { if (!duplicateOnly(error)) throw error; }
    const result = await MailboxLease.updateOne({ _id, $or: [{ until: { $lte: now } }, { token }] }, { $set: { token, until: new Date(now.getTime() + LEASE_MS) } });
    return result.matchedCount === 1;
  },
  async releaseMailbox(email, token) { await MailboxLease.updateOne({ _id: mailboxKey(email), token }, { $set: { token: null, until: new Date(0) } }); },
  async reserveQuota(job, day, limit) {
    const _id = quotaKey(job, day);
    const owner = "owners." + job.id;
    try { await MailboxQuota.updateOne({ _id }, { $setOnInsert: { count: 0, keys: [], owners: {} } }, { upsert: true }); }
    catch (error) { if (!duplicateOnly(error)) throw error; }
    // Claim versions fence reservation release: an expired worker can never
    // remove quota already adopted by a newer claim for the same logical send.
    if (await MailboxQuota.exists({ _id, keys: job.id })) {
      await MailboxQuota.updateOne({ _id, keys: job.id }, { $max: { [owner]: job.claimVersion } });
      return !!await MailboxQuota.exists({ _id, keys: job.id, [owner]: job.claimVersion });
    }
    const result = await MailboxQuota.updateOne({ _id, count: { $lt: limit }, keys: { $ne: job.id },
      $or: [{ [owner]: { $exists: false } }, { [owner]: { $lte: job.claimVersion } }],
    }, { $inc: { count: 1 }, $addToSet: { keys: job.id }, $max: { [owner]: job.claimVersion } });
    return result.modifiedCount === 1 || !!await MailboxQuota.exists({ _id, keys: job.id, [owner]: job.claimVersion });
  },
  async releaseQuota(job, day) {
    await MailboxQuota.updateOne({ _id: quotaKey(job, day), keys: job.id, ["owners." + job.id]: job.claimVersion }, { $inc: { count: -1 }, $pull: { keys: job.id } });
  },
  async prepare(job, payload) {
    const value = await SendJob.findOneAndUpdate({ ...owned(job), status: "claimed", payload: null }, { $set: { payload } }, { returnDocument: "after" });
    return value ? record(value) : null;
  },
  async begin(job, now) {
    const value = await SendJob.findOneAndUpdate({ ...owned(job), status: "claimed", leaseUntil: { $gt: now } }, { $set: {
      status: "sending", keyStartedAt: job.keyStartedAt ?? now,
    }, $inc: { attempts: 1 } }, { returnDocument: "after" });
    return value ? record(value) : null;
  },
  async defer(job, dueAt, reason) {
    await SendJob.updateOne(owned(job), { $set: { status: "queued", dueAt, claimToken: null, leaseUntil: null, lastError: reason }, ...(job.status === "sending" ? { $inc: { attempts: -1 } } : {}) });
  },
  async cancel(job, reason) {
    const result = await SendJob.updateOne(owned(job), { $set: { status: "cancelled", claimToken: null, leaseUntil: null, lastError: reason }, ...(job.status === "sending" ? { $inc: { attempts: -1 } } : {}) });
    if (result.modifiedCount) await Prospect.updateOne({ _id: job.prospectId, status: { $in: ["pending", "active"] }, [job.mode === "dry_run" ? "simulatedStep" : "currentStep"]: { $lt: job.stepNumber } }, { $set: { status: "cancelled" } });
  },
  async complete(job, result, now) {
    // A late real acknowledgment is still a real send even if a lease expired
    // or the operator stopped the campaign. Keep the recipient's stop status.
    const filter = result ? { _id: job.id, idempotencyKey: job.idempotencyKey, mode: "live" as const, status: { $nin: ["sent", "simulated"] as JobStatus[] } } : { ...owned(job), status: "sending" as const };
    await SendJob.updateOne(filter, { $set: {
      status: job.mode === "dry_run" ? "simulated" : "sent", completedAt: result?.sentAt ?? now, reconciledAt: null,
      messageId: result?.messageId ?? null, threadId: result?.threadId ?? null,
      rfcMessageId: result?.rfcMessageId ?? null, providerRequestId: result?.requestId ?? null,
      claimToken: null, leaseUntil: null, lastError: null, uncertain: false,
    } });
  },
  async failure(job, options) {
    await SendJob.updateOne(owned(job), { $set: {
      status: options.status, dueAt: options.dueAt, lastError: options.error,
      uncertain: options.uncertain, claimToken: null, leaseUntil: null, reconciledAt: null,
      ...(options.rotateKey ? { idempotencyKey: randomUUID(), keyStartedAt: null } : {}),
    } });
  },
  async report(campaignId, limit, now) {
    const campaign = await Campaign.findById(campaignId);
    const [totals, jobs, next] = await Promise.all([
      SendJob.aggregate<{ _id: JobStatus; count: number }>([{ $match: { campaignId: new mongoose.Types.ObjectId(campaignId) } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
      SendJob.find({ campaignId }).sort({ updatedAt: -1, _id: -1 }).limit(50),
      SendJob.findOne({ campaignId, status: "queued" }).sort({ dueAt: 1 }),
    ]);
    const recipients = await Prospect.find({ _id: { $in: jobs.map(value => value.prospectId) } }).select("email");
    const emails = new Map(recipients.map(value => [value.id, value.email]));
    const counts = Object.fromEntries(JOB_STATUSES.map(status => [status, 0])) as Record<JobStatus, number>;
    for (const value of totals) counts[value._id] = value.count;
    const day = utcDay(now);
    const quota = campaign?.mode && campaign.activationMailboxEmail ? await MailboxQuota.findById(quotaKey({ mode: campaign.mode as "live" | "dry_run", mailboxEmail: campaign.activationMailboxEmail }, day)) : null;
    return {
      mode: campaign?.mode === "live" || campaign?.mode === "dry_run" ? campaign.mode : null,
      counts, nextDueAt: next?.dueAt.toISOString() ?? null,
      jobs: jobs.map(value => ({ id: value.id, stepNumber: value.stepNumber, recipient: emails.get(value.prospectId.toString()) ?? "", status: value.status as JobStatus, attempts: value.attempts, dueAt: value.dueAt.toISOString(), completedAt: value.completedAt?.toISOString() ?? null, lastError: value.lastError ?? null })),
      quota: campaign?.mode ? { used: quota?.count ?? 0, limit, day, resetsAt: nextUtcDay(now).toISOString() } : null,
    };
  },
  async heartbeat(instance, dryRun, now) {
    await WorkerHeartbeat.updateOne({ _id: instance }, { $set: { dryRun, lastSeenAt: now, expiresAt: new Date(now.getTime() + 3600000) } }, { upsert: true });
  },
  async workers(now) {
    const values = await WorkerHeartbeat.find({ lastSeenAt: { $gt: new Date(now.getTime() - 120000) } }).sort({ lastSeenAt: -1 });
    return { online: values.length > 0, liveOnline: values.some(value => !value.dryRun), lastSeenAt: values[0]?.lastSeenAt.toISOString() ?? null };
  },
};
