import { randomUUID } from "node:crypto";
import type { MailboxRecord, MailboxStore } from "../src/mailboxes/types.js";
import type { SendMode } from "../src/campaigns/types.js";
import {
  JOB_STATUSES, LEASE_MS, SAFE_REPLAY_MS, nextUtcDay, utcDay,
  type SendJob, type SendPayload, type SendResult, type SendingStore, type JobStatus,
} from "../src/sending/types.js";
import { MemoryCampaigns } from "./campaign-memory.js";

export class MemorySending implements SendingStore {
  jobs = new Map<string, SendJob>();
  bindings = new Map<string, MailboxRecord>();
  reconciled = new Set<string>();
  quota = new Map<string, Set<string>>();
  quotaOwners = new Map<string, Map<string, number>>();
  locks = new Map<string, { token: string; until: Date }>();
  heartbeats = new Map<string, { dryRun: boolean; now: Date }>();
  results = new Map<string, SendResult>();
  nextId = 1;
  constructor(readonly campaigns: MemoryCampaigns, readonly mailboxes: MailboxStore) {}
  private jobKey(job: Pick<SendJob, "mailboxEmail" | "mode">, day: string) { return job.mode + ":" + job.mailboxEmail.toLowerCase() + ":" + day; }
  private owned(job: SendJob) {
    const current = this.jobs.get(job.id);
    return current && current.claimToken === job.claimToken && ["claimed", "sending"].includes(current.status) ? current : null;
  }
  private ensure(campaignId: string, prospectId: string, stepNumber: number, dueAt: Date) {
    if ([...this.jobs.values()].some(job => job.campaignId === campaignId && job.prospectId === prospectId && job.stepNumber === stepNumber)) return;
    const campaign = this.campaigns.campaigns.get(campaignId)!;
    const mailbox = this.bindings.get(campaignId)!;
    const id = (this.nextId++).toString(16).padStart(24, "0");
    this.jobs.set(id, {
      id, campaignId, prospectId, stepNumber, dueAt, mailboxId: mailbox.id, mailboxEmail: mailbox.email, grantId: mailbox.grantId,
      mode: campaign.mode!, status: "queued", attempts: 0, claimToken: null, leaseUntil: null, claimVersion: 0,
      idempotencyKey: randomUUID(), keyStartedAt: null, uncertain: false, payload: null,
      completedAt: null, messageId: null, threadId: null, lastError: null,
    });
  }
  async activate(id: string, revision: string, mode: SendMode, mailbox: MailboxRecord, now: Date) {
    const campaign = this.campaigns.campaigns.get(id);
    if (!campaign) return null;
    if (campaign.status !== "draft") return campaign.mode === mode && ["active", "activating", "completed"].includes(campaign.status) ? structuredClone(campaign) : null;
    if (campaign.revision !== revision) return null;
    campaign.status = "active"; campaign.mode = mode; campaign.revision = randomUUID();
    this.bindings.set(id, structuredClone(mailbox));
    for (const prospect of this.campaigns.prospects.values()) if (prospect.campaignId === id && prospect.status === "pending") {
      this.ensure(id, prospect.id, 1, now); prospect.status = "active";
    }
    return structuredClone(campaign);
  }
  async stop(id: string, _now: Date) {
    const campaign = this.campaigns.campaigns.get(id);
    if (!campaign) return null;
    if (campaign.status === "draft") return structuredClone(campaign);
    campaign.status = "cancelled";
    for (const job of this.jobs.values()) if (job.campaignId === id && ["queued", "claimed"].includes(job.status)) {
      job.status = "cancelled"; job.claimToken = null; job.leaseUntil = null;
    }
    for (const prospect of this.campaigns.prospects.values()) if (prospect.campaignId === id && ["pending", "active"].includes(prospect.status)) prospect.status = "cancelled";
    return structuredClone(campaign);
  }
  async reconcile(now: Date, maxAttempts: number) {
    for (const job of this.jobs.values()) {
      if (job.leaseUntil && job.leaseUntil <= now && job.status === "claimed") {
        job.status = "queued"; job.dueAt = now; job.claimToken = null; job.leaseUntil = null;
      } else if (job.leaseUntil && job.leaseUntil <= now && job.status === "sending") {
        job.status = job.keyStartedAt && now.getTime() - job.keyStartedAt.getTime() < SAFE_REPLAY_MS && job.attempts < maxAttempts ? "queued" : "unknown";
        job.uncertain = true; job.dueAt = now; job.claimToken = null; job.leaseUntil = null;
      }
    }
    for (const prospect of this.campaigns.prospects.values()) {
      const campaign = this.campaigns.campaigns.get(prospect.campaignId)!;
      if (prospect.status === "pending" && ["active", "activating", "completed"].includes(campaign.status) && campaign.mode) {
        campaign.status = "active"; this.ensure(campaign.id, prospect.id, 1, now); prospect.status = "active";
      }
    }
    for (const job of [...this.jobs.values()]) {
      if (!(["sent", "simulated", "failed", "unknown"] as JobStatus[]).includes(job.status) || this.reconciled.has(job.id)) continue;
      const campaign = this.campaigns.campaigns.get(job.campaignId)!;
      const prospect = this.campaigns.prospects.get(job.prospectId)!;
      if (job.status === "sent" || job.status === "simulated") {
        const field = job.mode === "dry_run" ? "simulatedStep" : "currentStep";
        prospect[field] = Math.max(prospect[field], job.stepNumber);
        if (["pending", "active"].includes(prospect.status)) {
          if (job.stepNumber === campaign.steps.length) prospect.status = "completed";
          else if (["active", "activating"].includes(campaign.status)) {
            const next = campaign.steps[job.stepNumber]!;
            this.ensure(campaign.id, prospect.id, next.stepNumber, new Date(job.completedAt!.getTime() + next.delayMinutes * 60000));
          }
        }
      } else if (["pending", "active"].includes(prospect.status)) prospect.status = "failed";
      this.reconciled.add(job.id);
    }
    for (const campaign of this.campaigns.campaigns.values()) {
      if (campaign.status === "active" && ![...this.campaigns.prospects.values()].some(row => row.campaignId === campaign.id && ["pending", "active"].includes(row.status)) &&
        ![...this.jobs.values()].some(row => row.campaignId === campaign.id && ["queued", "claimed", "sending"].includes(row.status))) campaign.status = "completed";
    }
  }
  async claim(now: Date, allowLive: boolean) {
    const job = [...this.jobs.values()].filter(row => row.status === "queued" && row.dueAt <= now && (row.mode === "dry_run" || allowLive)).sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime() || a.id.localeCompare(b.id))[0];
    if (!job) return null;
    job.status = "claimed"; job.claimToken = randomUUID(); job.leaseUntil = new Date(now.getTime() + LEASE_MS); job.claimVersion++;
    return structuredClone(job);
  }
  async context(job: SendJob) {
    const campaign = this.campaigns.campaigns.get(job.campaignId);
    const prospect = this.campaigns.prospects.get(job.prospectId);
    const mailbox = await this.mailboxes.find(job.mailboxId);
    return campaign && prospect && mailbox && this.owned(job) ? structuredClone({ campaign, prospect, mailbox }) : null;
  }
  async acquireMailbox(email: string, token: string, now: Date) {
    const key = email.toLowerCase(); const current = this.locks.get(key);
    if (current && current.until > now && current.token !== token) return false;
    this.locks.set(key, { token, until: new Date(now.getTime() + LEASE_MS) }); return true;
  }
  async releaseMailbox(email: string, token: string) { if (this.locks.get(email.toLowerCase())?.token === token) this.locks.delete(email.toLowerCase()); }
  async reserveQuota(job: SendJob, day: string, limit: number) {
    const key = this.jobKey(job, day); const keys = this.quota.get(key) ?? new Set<string>();
    const owners = this.quotaOwners.get(key) ?? new Map<string, number>();
    if ((owners.get(job.id) ?? 0) > job.claimVersion) return false;
    if (keys.has(job.id)) { owners.set(job.id, job.claimVersion); this.quotaOwners.set(key, owners); return true; }
    if (keys.size >= limit) return false;
    keys.add(job.id); owners.set(job.id, job.claimVersion); this.quota.set(key, keys); this.quotaOwners.set(key, owners); return true;
  }
  async releaseQuota(job: SendJob, day: string) { const key = this.jobKey(job, day); if (this.quotaOwners.get(key)?.get(job.id) === job.claimVersion) this.quota.get(key)?.delete(job.id); }
  async prepare(job: SendJob, payload: SendPayload) { const current = this.owned(job); if (!current) return null; current.payload = structuredClone(payload); return structuredClone(current); }
  async begin(job: SendJob, now: Date) {
    const current = this.owned(job);
    if (!current || !current.leaseUntil || current.leaseUntil <= now) return null;
    current.status = "sending"; current.attempts++; current.keyStartedAt ??= now;
    return structuredClone(current);
  }
  async defer(job: SendJob, dueAt: Date, reason: string) {
    const current = this.owned(job); if (!current) return;
    if (job.status === "sending") current.attempts--;
    Object.assign(current, { status: "queued", dueAt, claimToken: null, leaseUntil: null, lastError: reason });
  }
  async cancel(job: SendJob, reason: string) {
    const current = this.owned(job); if (!current) return;
    if (job.status === "sending") current.attempts--;
    Object.assign(current, { status: "cancelled", claimToken: null, leaseUntil: null, lastError: reason });
    const prospect = this.campaigns.prospects.get(job.prospectId)!;
    if (["pending", "active"].includes(prospect.status) && prospect[job.mode === "dry_run" ? "simulatedStep" : "currentStep"] < job.stepNumber) prospect.status = "cancelled";
  }
  async complete(job: SendJob, result: SendResult | null, now: Date) {
    const current = result ? this.jobs.get(job.id) : this.owned(job);
    if (!current || current.idempotencyKey !== job.idempotencyKey || ["sent", "simulated"].includes(current.status)) return;
    Object.assign(current, { status: job.mode === "dry_run" ? "simulated" : "sent", completedAt: result?.sentAt ?? now, messageId: result?.messageId ?? null, threadId: result?.threadId ?? null, uncertain: false, claimToken: null, leaseUntil: null, lastError: null });
    this.reconciled.delete(job.id); if (result) this.results.set(job.id, structuredClone(result));
  }
  async failure(job: SendJob, options: { status: "queued" | "failed" | "unknown"; dueAt: Date; error: string; uncertain: boolean; rotateKey: boolean }) {
    const current = this.owned(job); if (!current) return;
    Object.assign(current, { status: options.status, dueAt: options.dueAt, lastError: options.error, uncertain: options.uncertain, claimToken: null, leaseUntil: null });
    if (options.rotateKey) { current.idempotencyKey = randomUUID(); current.keyStartedAt = null; }
    this.reconciled.delete(job.id);
  }
  async report(campaignId: string, limit: number, now: Date) {
    const rows = [...this.jobs.values()].filter(job => job.campaignId === campaignId);
    const campaign = this.campaigns.campaigns.get(campaignId)!;
    const counts = Object.fromEntries(JOB_STATUSES.map(status => [status, rows.filter(job => job.status === status).length])) as Record<JobStatus, number>;
    const next = rows.filter(job => job.status === "queued").sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())[0];
    const sample = rows[0]; const day = utcDay(now);
    return { mode: campaign.mode, counts, nextDueAt: next?.dueAt.toISOString() ?? null,
      jobs: rows.slice(0, 50).map(job => ({ id: job.id, stepNumber: job.stepNumber, recipient: this.campaigns.prospects.get(job.prospectId)!.email, status: job.status, attempts: job.attempts, dueAt: job.dueAt.toISOString(), completedAt: job.completedAt?.toISOString() ?? null, lastError: job.lastError })),
      quota: sample ? { used: this.quota.get(this.jobKey(sample, day))?.size ?? 0, limit, day, resetsAt: nextUtcDay(now).toISOString() } : null,
    };
  }
  async heartbeat(instance: string, dryRun: boolean, now: Date) { this.heartbeats.set(instance, { dryRun, now }); }
  async workers(now: Date) {
    const rows = [...this.heartbeats.values()].filter(row => now.getTime() - row.now.getTime() < 120000).sort((a, b) => b.now.getTime() - a.now.getTime());
    return { online: rows.length > 0, liveOnline: rows.some(row => !row.dryRun), lastSeenAt: rows[0]?.now.toISOString() ?? null };
  }
}
