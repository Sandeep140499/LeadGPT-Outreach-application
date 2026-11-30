import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { CampaignDraftError } from "./types.js";
import type {
  CampaignInput, CampaignRecord, CampaignStatus, CampaignStore,
  CampaignStep, ProspectFields, ProspectRecord,
} from "./types.js";

const stepSchema = new mongoose.Schema({
  stepNumber: { type: Number, required: true },
  delayMinutes: { type: Number, required: true },
  subject: { type: String, required: true },
  body: { type: String, required: true },
}, { _id: false });

const campaignSchema = new mongoose.Schema({
  name: { type: String, required: true },
  mailboxId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "Mailbox" },
  status: { type: String, enum: ["draft", "activating", "active", "completed", "cancelled"], required: true, default: "draft" },
  mode: { type: String, enum: ["dry_run", "live", null], default: null },
  activatedAt: { type: Date, default: null },
  activationGrantId: { type: String, default: null },
  activationMailboxEmail: { type: String, default: null },
  lastImportStartedAt: { type: Date, default: null },
  revision: { type: String, required: true },
  steps: { type: [stepSchema], required: true },
}, { timestamps: true, versionKey: false });
campaignSchema.index({ createdAt: -1 });
export const Campaign = mongoose.model("Campaign", campaignSchema);

const prospectSchema = new mongoose.Schema({
  campaignId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "Campaign" },
  firstName: { type: String, required: true },
  lastName: { type: String, default: "" },
  email: { type: String, required: true },
  company: { type: String, default: "" },
  title: { type: String, default: "" },
  status: { type: String, enum: ["pending", "active", "replied", "completed", "failed", "cancelled"], required: true, default: "pending" },
  currentStep: { type: Number, required: true, default: 0 },
  simulatedStep: { type: Number, required: true, default: 0 },
  controlledAddressConfirmedAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });
prospectSchema.index({ campaignId: 1, email: 1 }, { unique: true });
prospectSchema.index({ campaignId: 1, createdAt: 1, _id: 1 });
export const Prospect = mongoose.model("Prospect", prospectSchema);

function campaignRecord(value: {
  _id: mongoose.Types.ObjectId; name: string; mailboxId: mongoose.Types.ObjectId;
  status: string; revision: string; steps: CampaignStep[]; createdAt: Date; updatedAt: Date;
  mode?: string | null;
}): CampaignRecord {
  return {
    id: value._id.toString(), name: value.name, mailboxId: value.mailboxId.toString(),
    status: value.status as CampaignStatus, revision: value.revision,
    steps: value.steps.map(step => ({
      stepNumber: step.stepNumber, delayMinutes: step.delayMinutes,
      subject: step.subject, body: step.body,
    })),
    createdAt: value.createdAt, updatedAt: value.updatedAt,
    mode: value.mode === "live" || value.mode === "dry_run" ? value.mode : null,
  };
}
export function prospectRecord(value: {
  _id: mongoose.Types.ObjectId; campaignId: mongoose.Types.ObjectId;
  firstName: string; lastName: string; email: string; company: string; title: string;
  status: string; currentStep: number;
  simulatedStep?: number;
}): ProspectRecord {
  return {
    id: value._id.toString(), campaignId: value.campaignId.toString(),
    firstName: value.firstName, lastName: value.lastName, email: value.email,
    company: value.company, title: value.title,
    status: value.status as ProspectRecord["status"], currentStep: value.currentStep,
    simulatedStep: value.simulatedStep ?? 0,
  };
}

export const mongoCampaigns: CampaignStore = {
  async list() {
    const values = await Campaign.find().select("-steps.subject -steps.body").sort({ createdAt: -1 }).limit(100);
    const totals = await Prospect.aggregate<{ _id: mongoose.Types.ObjectId; total: number }>([
      { $match: { campaignId: { $in: values.map(value => value._id) } } },
      { $group: { _id: "$campaignId", total: { $sum: 1 } } },
    ]);
    const counts = new Map(totals.map(value => [value._id.toString(), value.total]));
    return values.map(value => ({
      id: value._id.toString(), name: value.name, mailboxId: value.mailboxId.toString(),
      status: value.status as CampaignStatus, revision: value.revision,
      createdAt: value.createdAt, updatedAt: value.updatedAt, stepCount: value.steps.length,
      prospectCount: counts.get(value._id.toString()) ?? 0,
      mode: value.mode === "live" || value.mode === "dry_run" ? value.mode : null,
    }));
  },
  async find(id) {
    if (!mongoose.isObjectIdOrHexString(id)) return null;
    const result = await Campaign.findById(id);
    return result ? campaignRecord(result) : null;
  },
  async create(input: CampaignInput) {
    return campaignRecord(await Campaign.create({
      ...input, status: "draft", revision: randomUUID(),
    }));
  },
  async updateDraft(id, revision, input) {
    const result = await Campaign.findOneAndUpdate(
      { _id: id, status: "draft", revision },
      { $set: { ...input, revision: randomUUID() } },
      { returnDocument: "after", runValidators: true },
    );
    return result ? campaignRecord(result) : null;
  },
  async countProspects(campaignId) {
    return Prospect.countDocuments({ campaignId });
  },
  async importProspects(campaignId: string, rows: ProspectFields[]) {
    if (!rows.length) return new Set<string>();
    // Authorize the import atomically with the draft status. An already-started
    // import may finish during activation; the worker enrolls late pending rows.
    const allowed = await Campaign.updateOne({ _id: campaignId, status: "draft" }, { $set: { lastImportStartedAt: new Date() } });
    if (!allowed.matchedCount) throw new CampaignDraftError();
    const operations = rows.map(row => ({
      updateOne: {
        filter: { campaignId: new mongoose.Types.ObjectId(campaignId), email: row.email },
        update: { $setOnInsert: {
          ...row, status: "pending" as const, currentStep: 0, simulatedStep: 0,
          controlledAddressConfirmedAt: new Date(),
        } },
        upsert: true,
      },
    }));
    let insertedIndexes: string[];
    try {
      const result = await Prospect.bulkWrite(operations, { ordered: false });
      insertedIndexes = Object.keys(result.upsertedIds);
    } catch (error) {
      // Concurrent imports can hit the unique (campaignId,email) index. Keep
      // successful inserts, and treat only duplicate-key failures as duplicates.
      if (!error || typeof error !== "object") throw error;
      const bulkError = error as {
        writeErrors?: Array<{ code?: number }>;
        result?: { upsertedIds?: Record<string, unknown>; getWriteConcernError?: () => unknown };
      };
      if (!bulkError.writeErrors?.length ||
        !bulkError.writeErrors.every(value => value.code === 11000) ||
        !bulkError.result?.upsertedIds || bulkError.result.getWriteConcernError?.()
      ) throw error;
      insertedIndexes = Object.keys(bulkError.result.upsertedIds);
    }
    return new Set(insertedIndexes.map(index => rows[Number(index)]!.email));
  },
  async listProspects(campaignId, page, limit) {
    const [values, total] = await Promise.all([
      Prospect.find({ campaignId }).sort({ createdAt: 1, _id: 1 }).skip((page - 1) * limit).limit(limit),
      Prospect.countDocuments({ campaignId }),
    ]);
    return { prospects: values.map(prospectRecord), total };
  },
  async findProspect(campaignId, id) {
    if (!mongoose.isObjectIdOrHexString(id)) return null;
    const result = await Prospect.findOne({ _id: id, campaignId });
    return result ? prospectRecord(result) : null;
  },
};
