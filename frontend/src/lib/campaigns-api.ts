import { ApiError, apiRequest } from "./api";

export interface CampaignStep {
  stepNumber: number;
  delayMinutes: number;
  subject: string;
  body: string;
}
export interface CampaignInput {
  name: string;
  mailboxId: string;
  steps: CampaignStep[];
}
export interface CampaignSummary {
  id: string;
  name: string;
  mailboxId: string;
  status: "draft" | "activating" | "active" | "completed" | "cancelled";
  mode: "dry_run" | "live" | null;
  revision: string;
  createdAt: string;
  updatedAt: string;
  stepCount: number;
  prospectCount: number;
}
export interface Campaign extends Omit<CampaignSummary, "stepCount"> {
  steps: CampaignStep[];
}
export interface Prospect {
  id: string;
  campaignId: string;
  firstName: string;
  lastName: string;
  email: string;
  company: string;
  title: string;
  status: "pending" | "active" | "replied" | "completed" | "failed" | "cancelled";
  currentStep: number;
  simulatedStep: number;
}
export interface ProspectPage {
  prospects: Prospect[];
  total: number;
  page: number;
  limit: number;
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
export interface EmailPreview {
  recipient: string;
  stepNumber: number;
  subject: string;
  body: string;
}

const malformed = () => new ApiError(0, "We could not read the campaign response. Reload and try again.");
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw malformed();
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== "string") throw malformed();
  return value;
}
function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw malformed();
  return value;
}
function array<T>(value: unknown, reader: (entry: unknown) => T): T[] {
  if (!Array.isArray(value)) throw malformed();
  return value.map(reader);
}
function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  if (typeof value !== "string" || !choices.includes(value as T)) throw malformed();
  return value as T;
}
function readStep(value: unknown): CampaignStep {
  const row = object(value);
  return { stepNumber: number(row.stepNumber), delayMinutes: number(row.delayMinutes), subject: string(row.subject), body: string(row.body) };
}
function readMetadata(value: unknown) {
  const row = object(value);
  return {
    id: string(row.id), name: string(row.name), mailboxId: string(row.mailboxId),
    status: choice(row.status, ["draft", "activating", "active", "completed", "cancelled"] as const),
    mode: row.mode === null ? null : choice(row.mode, ["dry_run", "live"] as const),
    revision: string(row.revision), createdAt: string(row.createdAt), updatedAt: string(row.updatedAt),
    prospectCount: number(row.prospectCount),
  };
}
export function readCampaign(value: unknown): Campaign {
  return { ...readMetadata(value), steps: array(object(value).steps, readStep) };
}
function readProspect(value: unknown): Prospect {
  const row = object(value);
  return {
    id: string(row.id), campaignId: string(row.campaignId), firstName: string(row.firstName),
    lastName: string(row.lastName), email: string(row.email), company: string(row.company), title: string(row.title),
    status: choice(row.status, ["pending", "active", "replied", "completed", "failed", "cancelled"] as const),
    currentStep: number(row.currentStep), simulatedStep: number(row.simulatedStep),
  };
}
const path = (id: string) => "/campaigns/" + encodeURIComponent(id);

export async function getCampaigns(signal?: AbortSignal): Promise<CampaignSummary[]> {
  const body = object(await apiRequest("/campaigns", { signal }));
  return array(body.campaigns, value => ({ ...readMetadata(value), stepCount: number(object(value).stepCount) }));
}
export async function getDefaultSteps(signal?: AbortSignal): Promise<CampaignStep[]> {
  return array(object(await apiRequest("/campaigns/templates", { signal })).steps, readStep);
}
export async function getCampaign(id: string, signal?: AbortSignal): Promise<Campaign> {
  return readCampaign(object(await apiRequest(path(id), { signal })).campaign);
}
export async function saveCampaign(input: CampaignInput, existing?: Campaign | null): Promise<Campaign> {
  const response = await apiRequest(existing ? path(existing.id) : "/campaigns", {
    method: existing ? "PATCH" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, ...(existing ? { revision: existing.revision } : {}) }),
  });
  return readCampaign(object(response).campaign);
}
export async function getProspects(id: string, page: number, signal?: AbortSignal): Promise<ProspectPage> {
  const row = object(await apiRequest(path(id) + "/prospects?page=" + page + "&limit=50", { signal }));
  return { prospects: array(row.prospects, readProspect), total: number(row.total), page: number(row.page), limit: number(row.limit) };
}
export async function importProspects(id: string, csv: string): Promise<{ report: ImportReport; prospectCount: number }> {
  const result = object(await apiRequest(path(id) + "/prospects/import", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ csv, controlledAddressesConfirmed: true }),
  }));
  const report = object(result.report);
  return {
    prospectCount: number(result.prospectCount),
    report: {
      totalRows: number(report.totalRows), importedCount: number(report.importedCount),
      duplicateCount: number(report.duplicateCount), invalidCount: number(report.invalidCount),
      rows: array(report.rows, value => {
        const row = object(value);
        return {
          row: number(row.row), email: row.email === undefined ? undefined : string(row.email),
          status: choice(row.status, ["imported", "duplicate", "invalid"] as const), message: string(row.message),
        };
      }),
    },
  };
}
export async function getEmailPreview(id: string, prospectId: string, stepNumber: number): Promise<EmailPreview> {
  const query = new URLSearchParams({ prospectId, stepNumber: String(stepNumber) });
  const row = object(object(await apiRequest(path(id) + "/preview?" + query)).preview);
  return { recipient: string(row.recipient), stepNumber: number(row.stepNumber), subject: string(row.subject), body: string(row.body) };
}
