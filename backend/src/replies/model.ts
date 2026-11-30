import mongoose from "mongoose";
import { CLASSIFICATIONS } from "./types.js";

const eventSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  grantId: { type: String, required: true }, providerMessageId: { type: String, required: true },
  eventId: { type: String, default: "" }, eventType: { type: String, required: true },
  message: { type: mongoose.Schema.Types.Mixed, required: true },
  status: { type: String, enum: ["pending", "processing", "retry", "done", "ignored", "review", "failed"], required: true },
  attempts: { type: Number, default: 0 }, dueAt: { type: Date, required: true },
  claimToken: { type: String, default: null }, leaseUntil: { type: Date, default: null },
  blocksSending: { type: Boolean, default: false }, deliveryCount: { type: Number, default: 0 },
  lastReceivedAt: { type: Date, required: true, default: Date.now },
  campaignId: { type: mongoose.Schema.Types.ObjectId, default: null, ref: "Campaign" },
  prospectId: { type: mongoose.Schema.Types.ObjectId, default: null, ref: "Prospect" },
  jobId: { type: mongoose.Schema.Types.ObjectId, default: null, ref: "SendJob" },
  mailboxEmail: { type: String, default: "" },
  classification: { type: String, enum: CLASSIFICATIONS, required: true, default: "OTHER" },
  matchedAt: { type: Date, default: null }, stopAppliedAt: { type: Date, default: null },
  lastError: { type: String, default: null }, expiresAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });
eventSchema.index({ grantId: 1, providerMessageId: 1 }, { unique: true });
eventSchema.index({ status: 1, dueAt: 1 });
eventSchema.index({ grantId: 1, blocksSending: 1, status: 1 });
eventSchema.index({ campaignId: 1, prospectId: 1 });
eventSchema.index({ matchedAt: -1 });
eventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const InboundEvent = mongoose.model("InboundEvent", eventSchema);
