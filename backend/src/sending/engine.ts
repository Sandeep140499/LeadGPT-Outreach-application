import { renderStep } from "../campaigns/templates.js";
import type { WorkerConfig } from "../config.js";
import { htmlBody, SendFailure } from "./nylas.js";
import {
  SAFE_REPLAY_MS, nextUtcDay, utcDay,
  type JobContext, type SendJob, type SendingStore, type SendProvider,
} from "./types.js";

function eligibility(job: SendJob, context: JobContext | null): "eligible" | "wait" | "cancel" {
  if (!context || context.campaign.status === "cancelled" || context.prospect.status === "replied" ||
    context.prospect.status === "cancelled" || context.prospect.status === "failed" ||
    context.campaign.mode !== job.mode || context.mailbox.status === "disconnected" ||
    context.mailbox.grantId !== job.grantId) return "cancel";
  if (context.campaign.status !== "active" || context.mailbox.status !== "connected") return "wait";
  if (context.pendingReply && !job.uncertain) return "wait";
  const progress = job.mode === "dry_run" ? context.prospect.simulatedStep : context.prospect.currentStep;
  if (progress >= job.stepNumber) return "cancel";
  return progress === job.stepNumber - 1 ? "eligible" : "wait";
}

export function retryBackoff(attempt: number) { return Math.min(300000, 30000 * 2 ** Math.max(0, attempt - 1)); }

export class SendingEngine {
  constructor(
    private readonly store: SendingStore,
    private readonly provider: SendProvider | null,
    private readonly config: WorkerConfig,
    private readonly now: () => Date = () => new Date(),
    private readonly log: (value: Record<string, unknown>) => void = value => console.log(JSON.stringify(value)),
  ) {}

  async tick() {
    await this.store.reconcile(this.now(), this.config.maxAttempts);
    const job = await this.store.claim(this.now(), !this.config.dryRun && this.provider !== null);
    if (!job) return false;
    const token = job.claimToken!;
    if (!await this.store.acquireMailbox(job.mailboxEmail, token, this.now())) {
      await this.store.defer(job, new Date(this.now().getTime() + this.config.pollMs), "Another job is using this mailbox");
      return true;
    }
    try { await this.process(job); }
    finally { await this.store.releaseMailbox(job.mailboxEmail, token); }
    return true;
  }

  private async process(original: SendJob) {
    let job = original;
    const context = await this.store.context(job);
    const state = eligibility(job, context);
    if (state === "cancel") { await this.store.cancel(job, "Campaign or recipient is no longer eligible"); return; }
    if (state === "wait") { await this.store.defer(job, new Date(this.now().getTime() + (context?.pendingReply ? Math.max(1000, this.config.pollMs) : 60000)), context?.pendingReply ? "Checking a possible incoming reply before sending" : "Waiting for campaign, mailbox or previous step"); return; }
    if (job.attempts >= this.config.maxAttempts ||
      (job.uncertain && job.keyStartedAt && this.now().getTime() - job.keyStartedAt.getTime() >= SAFE_REPLAY_MS)) {
      await this.store.failure(job, { status: job.uncertain ? "unknown" : "failed", dueAt: this.now(), error: "Automatic retries stopped; inspect Sent Items before any manual retry", uncertain: job.uncertain, rotateKey: false });
      return;
    }
    if (!job.payload) {
      const step = context!.campaign.steps.find(value => value.stepNumber === job.stepNumber);
      if (!step) { await this.store.cancel(job, "Email step no longer exists"); return; }
      let rendered;
      try { rendered = renderStep(step, context!.prospect); }
      catch {
        await this.store.failure(job, { status: "failed", dueAt: this.now(), error: "Email personalization failed; check the saved template", uncertain: false, rotateKey: false });
        return;
      }
      const prepared = await this.store.prepare(job, {
          to: [{ name: [context!.prospect.firstName, context!.prospect.lastName].filter(Boolean).join(" "), email: context!.prospect.email }],
          subject: rendered.subject, body: htmlBody(rendered.body),
        });
      if (!prepared) return;
      job = prepared;
    }
    const day = utcDay(this.now());
    if (!await this.store.reserveQuota(job, day, this.config.dailyLimit)) {
      await this.store.defer(job, nextUtcDay(this.now()), "Daily mailbox quota reached; deferred until 00:00 UTC");
      return;
    }
    const started = await this.store.begin(job, this.now());
    if (!started) return;
    job = started;
    // This is deliberately the final database read before invoking the sender.
    // A reply committed after this read may still race with the in-flight send.
    const finalContext = await this.store.context(job);
    const finalState = eligibility(job, finalContext);
    if (finalState !== "eligible") {
      await this.store.releaseQuota(job, day);
      if (finalState === "cancel") await this.store.cancel(job, "Recipient replied or campaign/mailbox was stopped before dispatch");
      else await this.store.defer(job, new Date(this.now().getTime() + (finalContext?.pendingReply ? Math.max(1000, this.config.pollMs) : 60000)), finalContext?.pendingReply ? "Checking a possible incoming reply before sending" : "Mailbox or campaign changed before dispatch");
      return;
    }
    if (!job.leaseUntil || job.leaseUntil <= this.now()) {
      await this.store.defer(job, this.now(), "Claim expired before dispatch");
      return;
    }
    if (utcDay(this.now()) !== day) {
      if (!job.uncertain) await this.store.releaseQuota(job, day);
      await this.store.defer(job, this.now(), "UTC day changed before dispatch; reserve today's quota first");
      return;
    }
    if (job.uncertain && job.keyStartedAt && this.now().getTime() - job.keyStartedAt.getTime() >= SAFE_REPLAY_MS) {
      await this.store.failure(job, { status: "unknown", dueAt: this.now(), error: "Safe provider replay window expired before dispatch; inspect Sent Items", uncertain: true, rotateKey: false });
      return;
    }
    if (job.mode === "dry_run") {
      this.log({ event: "dry_run", jobId: job.id, campaignId: job.campaignId, step: job.stepNumber, to: job.payload!.to[0]!.email, subject: job.payload!.subject, body: job.payload!.body });
      await this.store.complete(job, null, this.now());
      return;
    }
    let result;
    try { result = await this.provider!.send(job.grantId, job.payload!, job.idempotencyKey); }
    catch (failure) {
      if (!(failure instanceof SendFailure)) throw failure;
      const uncertain = failure.kind === "ambiguous";
      if (!uncertain) await this.store.releaseQuota(job, day);
      const exhausted = job.attempts >= this.config.maxAttempts;
      const retryable = failure.kind !== "rejected" && !exhausted;
      await this.store.failure(job, {
        status: retryable ? "queued" : uncertain ? "unknown" : "failed",
        dueAt: new Date(this.now().getTime() + Math.max(retryBackoff(job.attempts), failure.retryAfterMs)),
        error: failure.message, uncertain, rotateKey: failure.kind === "rate_limited",
      });
      this.log({ event: "send_error", jobId: job.id, kind: failure.kind, status: failure.status, requestId: failure.requestId, attempt: job.attempts });
      return;
    }
    // Keep persistence outside the provider catch: an acknowledged send followed
    // by a DB failure must recover with its original idempotency key and payload.
    await this.store.complete(job, result, this.now());
    this.log({ event: "sent", jobId: job.id, step: job.stepNumber, messageId: result.messageId });
  }
}
