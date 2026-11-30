import type { MailboxStore } from "../mailboxes/types.js";

export const PROSPECT_FIELDS = ["firstName", "lastName", "email", "company", "title"] as const;
export interface ProspectFields {
  firstName: string;
  lastName: string;
  email: string;
  company: string;
  title: string;
}
export interface CampaignStep {
  stepNumber: number;
  delayMinutes: number;
  subject: string;
  body: string;
}
export type CampaignStatus = "draft" | "activating" | "active" | "completed" | "cancelled";
export type SendMode = "dry_run" | "live";
export class CampaignDraftError extends Error {
  constructor() { super("The campaign is no longer a draft; reload it before importing"); this.name = "CampaignDraftError"; }
}
export interface CampaignInput {
  name: string;
  mailboxId: string;
  steps: CampaignStep[];
}
export interface CampaignRecord extends CampaignInput {
  id: string;
  status: CampaignStatus;
  revision: string;
  createdAt: Date;
  updatedAt: Date;
  mode: SendMode | null;
}
export interface CampaignSummary extends Omit<CampaignRecord, "steps"> {
  stepCount: number;
  prospectCount: number;
}
export interface ProspectRecord extends ProspectFields {
  id: string;
  campaignId: string;
  status: "pending" | "active" | "replied" | "completed" | "failed" | "cancelled";
  currentStep: number;
  simulatedStep: number;
}
export interface ImportRow {
  row: number;
  email?: string;
  status: "imported" | "duplicate" | "invalid";
  message: string;
}
export interface ImportReport {
  totalRows: number;
  importedCount: number;
  duplicateCount: number;
  invalidCount: number;
  rows: ImportRow[];
}
export interface CampaignStore {
  list(): Promise<CampaignSummary[]>;
  find(id: string): Promise<CampaignRecord | null>;
  create(input: CampaignInput): Promise<CampaignRecord>;
  updateDraft(id: string, revision: string, input: CampaignInput): Promise<CampaignRecord | null>;
  countProspects(campaignId: string): Promise<number>;
  importProspects(campaignId: string, rows: ProspectFields[]): Promise<Set<string>>;
  listProspects(campaignId: string, page: number, limit: number): Promise<{ prospects: ProspectRecord[]; total: number }>;
  findProspect(campaignId: string, id: string): Promise<ProspectRecord | null>;
}
export interface CampaignServices {
  store: CampaignStore;
  mailboxes: MailboxStore;
}
export function publicCampaign(value: CampaignRecord, prospectCount: number) {
  return {
    ...value, prospectCount,
    createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString(),
  };
}
export function publicCampaignSummary(value: CampaignSummary) {
  return { ...value, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() };
}
