import { ApiError, apiRequest, readMailbox, type Mailbox } from "./api";
import { readCampaign, type Campaign } from "./campaigns-api";

export type SendMode = "dry_run" | "live";
export interface SendingConfig {
  liveEnabled: boolean; dailyLimit: number; maxAttempts: number; pollMs: number;
  workers: { online: boolean; liveOnline: boolean; lastSeenAt: string | null };
  connectedMailboxes: Mailbox[];
}
export type JobStatus = "queued" | "claimed" | "sending" | "sent" | "simulated" | "failed" | "unknown" | "cancelled";
export interface SendingReport {
  mode: SendMode | null;
  counts: Record<JobStatus, number>;
  jobs: Array<{ id: string; stepNumber: number; recipient: string; status: JobStatus; attempts: number; dueAt: string; completedAt: string | null; lastError: string | null }>;
  nextDueAt: string | null;
  quota: { used: number; limit: number; day: string; resetsAt: string } | null;
}
const statuses: JobStatus[] = ["queued", "claimed", "sending", "sent", "simulated", "failed", "unknown", "cancelled"];
function fail(): never { throw new ApiError(0, "We could not read the sending status. Reload and try again."); }
function obj(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : fail(); }
function str(value: unknown) { return typeof value === "string" ? value : fail(); }
function num(value: unknown) { return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : fail(); }
function bool(value: unknown) { return typeof value === "boolean" ? value : fail(); }
function nullable(value: unknown) { return value === null ? null : str(value); }
function mode(value: unknown): SendMode | null { return value === null || value === "dry_run" || value === "live" ? value : fail(); }
export async function getSendingConfig(signal?: AbortSignal): Promise<SendingConfig> {
  const row = obj(await apiRequest("/sending/config", { signal })); const workers = obj(row.workers);
  if (!Array.isArray(row.connectedMailboxes)) fail();
  return { liveEnabled: bool(row.liveEnabled), dailyLimit: num(row.dailyLimit), maxAttempts: num(row.maxAttempts), pollMs: num(row.pollMs), connectedMailboxes: row.connectedMailboxes.map(readMailbox), workers: { online: bool(workers.online), liveOnline: bool(workers.liveOnline), lastSeenAt: nullable(workers.lastSeenAt) } };
}
export async function getSendingReport(id: string, signal?: AbortSignal): Promise<{ campaign: Campaign; report: SendingReport; mailbox: Mailbox | null }> {
  const body = obj(await apiRequest("/campaigns/" + encodeURIComponent(id) + "/sending", { signal }));
  const row = obj(body.report); const rawCounts = obj(row.counts);
  const counts = Object.fromEntries(statuses.map(status => [status, num(rawCounts[status])])) as Record<JobStatus, number>;
  if (!Array.isArray(row.jobs)) fail();
  const jobs = row.jobs.map(value => {
    const job = obj(value); const status = str(job.status) as JobStatus; if (!statuses.includes(status)) fail();
    return { id: str(job.id), stepNumber: num(job.stepNumber), recipient: str(job.recipient), status, attempts: num(job.attempts), dueAt: str(job.dueAt), completedAt: nullable(job.completedAt), lastError: nullable(job.lastError) };
  });
  const quota = row.quota === null ? null : obj(row.quota);
  return { campaign: readCampaign(body.campaign), mailbox: body.mailbox === null ? null : readMailbox(body.mailbox), report: { mode: mode(row.mode), counts, jobs, nextDueAt: nullable(row.nextDueAt), quota: quota ? { used: num(quota.used), limit: num(quota.limit), day: str(quota.day), resetsAt: str(quota.resetsAt) } : null } };
}
export async function saveSendingMailbox(campaign: Campaign, mailboxId: string): Promise<{ campaign: Campaign; mailbox: Mailbox }> {
  const response = obj(await apiRequest("/campaigns/" + encodeURIComponent(campaign.id) + "/mailbox", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision: campaign.revision, mailboxId }),
  }));
  return { campaign: readCampaign(response.campaign), mailbox: readMailbox(response.mailbox) };
}
export async function activateCampaign(campaign: Campaign, selectedMode: SendMode): Promise<Campaign> {
  return readCampaign(obj(await apiRequest("/campaigns/" + encodeURIComponent(campaign.id) + "/activate", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision: campaign.revision, mode: selectedMode, controlledAddressesConfirmed: true }),
  })).campaign);
}
export async function stopCampaign(id: string): Promise<Campaign> {
  return readCampaign(obj(await apiRequest("/campaigns/" + encodeURIComponent(id) + "/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).campaign);
}
