import type { CampaignRecord, ProspectRecord, SendMode } from "../campaigns/types.js";
import type { MailboxRecord } from "../mailboxes/types.js";
import type { WorkerConfig } from "../config.js";

export type JobStatus = "queued" | "claimed" | "sending" | "sent" | "simulated" | "failed" | "unknown" | "cancelled";
export interface SendPayload { to: Array<{ name: string; email: string }>; subject: string; body: string; }
export interface SendResult { messageId: string; threadId: string; rfcMessageId?: string; requestId?: string; sentAt?: Date; }
export interface SendJob {
  id: string; campaignId: string; prospectId: string; mailboxId: string;
  mailboxEmail: string; grantId: string; mode: SendMode; stepNumber: number;
  status: JobStatus; dueAt: Date; attempts: number;
  claimToken: string | null; leaseUntil: Date | null; claimVersion: number;
  idempotencyKey: string; keyStartedAt: Date | null; uncertain: boolean;
  payload: SendPayload | null; completedAt: Date | null;
  messageId: string | null; threadId: string | null; lastError: string | null;
}
export interface JobContext { campaign: CampaignRecord; prospect: ProspectRecord; mailbox: MailboxRecord; pendingReply?: boolean; }
export interface SendingReport {
  mode: SendMode | null;
  counts: Record<JobStatus, number>;
  jobs: Array<{ id: string; stepNumber: number; recipient: string; status: JobStatus; attempts: number; dueAt: string; completedAt: string | null; lastError: string | null }>;
  nextDueAt: string | null;
  quota: { used: number; limit: number; day: string; resetsAt: string } | null;
}
export interface SendingStore {
  activate(id: string, revision: string, mode: SendMode, mailbox: MailboxRecord, now: Date): Promise<CampaignRecord | null>;
  stop(id: string, now: Date): Promise<CampaignRecord | null>;
  reconcile(now: Date, maxAttempts: number): Promise<void>;
  claim(now: Date, allowLive: boolean): Promise<SendJob | null>;
  context(job: SendJob): Promise<JobContext | null>;
  acquireMailbox(email: string, token: string, now: Date): Promise<boolean>;
  releaseMailbox(email: string, token: string): Promise<void>;
  reserveQuota(job: SendJob, day: string, limit: number): Promise<boolean>;
  releaseQuota(job: SendJob, day: string): Promise<void>;
  prepare(job: SendJob, payload: SendPayload): Promise<SendJob | null>;
  begin(job: SendJob, now: Date): Promise<SendJob | null>;
  defer(job: SendJob, dueAt: Date, reason: string): Promise<void>;
  cancel(job: SendJob, reason: string): Promise<void>;
  complete(job: SendJob, result: SendResult | null, now: Date): Promise<void>;
  failure(job: SendJob, options: { status: "queued" | "failed" | "unknown"; dueAt: Date; error: string; uncertain: boolean; rotateKey: boolean }): Promise<void>;
  report(campaignId: string, limit: number, now: Date): Promise<SendingReport>;
  heartbeat(instance: string, dryRun: boolean, now: Date): Promise<void>;
  workers(now: Date): Promise<{ online: boolean; liveOnline: boolean; lastSeenAt: string | null }>;
}
export interface SendProvider { send(grantId: string, payload: SendPayload, key: string): Promise<SendResult>; }
export interface SendingServices { store: SendingStore; config: WorkerConfig; providerConfigured: boolean; repliesReady?: boolean; }

export const LEASE_MS = 120000;
// Nylas documents a one-hour key TTL. Stop automatic ambiguous retries earlier.
export const SAFE_REPLAY_MS = 50 * 60 * 1000;
export const JOB_STATUSES: JobStatus[] = ["queued", "claimed", "sending", "sent", "simulated", "failed", "unknown", "cancelled"];
export function utcDay(now: Date) { return now.toISOString().slice(0, 10); }
export function nextUtcDay(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}
