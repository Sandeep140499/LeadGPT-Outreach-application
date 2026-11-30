import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import type { GrantDetails, MailboxRecord, MailboxStatus, MailboxStore, OAuthStateStore } from "./types.js";

const oauthSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  bindingHash: { type: String, required: true },
  sessionId: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });
oauthSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const OAuthState = mongoose.model("MailboxOAuthState", oauthSchema);

const mailboxSchema = new mongoose.Schema({
  grantId: { type: String, required: true },
  email: { type: String, required: true },
  provider: { type: String, required: true },
  status: { type: String, enum: ["connected", "needs_reauth", "disconnecting", "disconnected"], required: true },
  revision: { type: String, required: true },
  connectedAt: { type: Date, required: true },
  lastCheckedAt: { type: Date, required: true },
  scopes: { type: [String], default: [] },
}, { timestamps: true, versionKey: false });
mailboxSchema.index({ grantId: 1 }, { unique: true });
export const Mailbox = mongoose.model("Mailbox", mailboxSchema);

export const mongoOAuthStates: OAuthStateStore = {
  async create(attempt) {
    await OAuthState.create({
      _id: attempt.stateHash, bindingHash: attempt.bindingHash,
      sessionId: attempt.sessionId, expiresAt: attempt.expiresAt,
    });
  },
  async consume(stateHash, bindingHash, sessionId, now) {
    return (await OAuthState.findOneAndDelete({
      _id: stateHash, bindingHash, sessionId, expiresAt: { $gt: now },
    })) !== null;
  },
};

function asRecord(value: {
  _id: mongoose.Types.ObjectId;
  grantId: string; email: string; provider: string; status: string;
  revision: string; connectedAt: Date; lastCheckedAt: Date; scopes: string[];
}): MailboxRecord {
  return {
    id: value._id.toString(), grantId: value.grantId, email: value.email,
    provider: value.provider, status: value.status as MailboxStatus,
    revision: value.revision, connectedAt: value.connectedAt,
    lastCheckedAt: value.lastCheckedAt, scopes: [...value.scopes],
  };
}

export const mongoMailboxes: MailboxStore = {
  async list() {
    return (await Mailbox.find({ status: { $ne: "disconnected" } }).sort({ connectedAt: -1 })).map(asRecord);
  },
  async find(id) {
    if (!mongoose.isObjectIdOrHexString(id)) return null;
    const result = await Mailbox.findById(id);
    return result ? asRecord(result) : null;
  },
  async saveConnected(grant: GrantDetails) {
    const excludedStatuses: MailboxStatus[] = ["disconnecting", "disconnected"];
    const filter = { grantId: grant.id, status: { $nin: excludedStatuses } };
    const now = new Date();
    const update = { $set: {
      email: grant.email, provider: grant.provider, status: "connected" as const,
      revision: randomUUID(), connectedAt: now, lastCheckedAt: now, scopes: grant.scopes,
    } };
    try {
      const result = await Mailbox.findOneAndUpdate(filter, update, { upsert: true, returnDocument: "after", runValidators: true });
      if (!result) throw new Error("Mailbox could not be saved");
      return asRecord(result);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 11000) {
        // A concurrent callback may have inserted the same grant. Never undo disconnect.
        const result = await Mailbox.findOneAndUpdate(filter, update, { returnDocument: "after", runValidators: true });
        if (result) return asRecord(result);
        throw new Error("Mailbox is being disconnected; finish disconnect before connecting again");
      }
      throw error;
    }
  },
  async setStatus(id, revision, status) {
    if (!mongoose.isObjectIdOrHexString(id)) return null;
    const result = await Mailbox.findOneAndUpdate(
      { _id: id, revision },
      { $set: { status, revision: randomUUID(), lastCheckedAt: new Date() } },
      { returnDocument: "after", runValidators: true },
    );
    return result ? asRecord(result) : null;
  },
};
