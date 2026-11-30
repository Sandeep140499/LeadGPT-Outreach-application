import { classifyReply } from "./classify.js";
import type { Classification, IncomingEvent, IncomingMessage, Notification, ReplyReader, ReplyStore } from "./types.js";

export class ReplyProcessor {
  constructor(
    private readonly store: ReplyStore,
    private readonly reader: ReplyReader | null,
    private readonly now: () => Date = () => new Date(),
    private readonly classifier: (message: IncomingMessage) => Classification = classifyReply,
  ) {}
  private async stopAndClassify(event: IncomingEvent, message: IncomingMessage) {
    await this.store.applyStop(event.id, this.now());
    let classification: Classification = "OTHER";
    try { classification = this.classifier(message); } catch { /* Stopping never depends on classification. */ }
    await this.store.updateContent(event, message, classification);
  }
  async accept(notification: Notification) {
    const { event, duplicate } = await this.store.intake(notification, this.now());
    if (event.campaignId) { await this.store.applyStop(event.id, this.now()); return { duplicate, matched: true }; }
    if (event.status === "ignored") return { duplicate, matched: false };
    const match = await this.store.match(event.message);
    if (match.kind === "matched") {
      const bound = await this.store.bind(event.id, match.job, this.now());
      await this.store.applyStop(bound.id, this.now());
      return { duplicate, matched: true };
    }
    return { duplicate, matched: false };
  }
  async tick() {
    await this.store.repairStops(this.now());
    const event = await this.store.claim(this.now());
    if (!event) return false;
    let message = event.message;
    try {
      if (this.reader && (!message.hasFullBody || !message.headers.length || !event.campaignId)) {
        message = await this.reader.getMessage(message.grantId, message.messageId);
      }
      const match = event.campaignId ? null : await this.store.match(message);
      if (event.campaignId || match?.kind === "matched") {
        if (!event.campaignId && match?.kind === "matched") await this.store.bind(event.id, match.job, this.now());
        await this.stopAndClassify(event, message);
        await this.store.finish(event, "done", null, false, this.now());
      } else if (match?.kind === "ambiguous") {
        await this.store.finish(event, "review", match.reason, true, this.now());
      } else if (match?.kind === "wait") {
        await this.retry(event, match.reason);
      } else {
        await this.store.finish(event, "ignored", match?.reason ?? "Unrelated notification", false, this.now());
      }
    } catch {
      await this.retry(event, event.campaignId ? "Reply stopped; full message enrichment is temporarily unavailable" : "Could not retrieve or process this message; check mailbox access and retry");
    }
    return true;
  }
  private async retry(event: IncomingEvent, reason: string) {
    if (event.attempts >= 8) {
      await this.store.finish(event, "failed", reason, !event.campaignId, this.now());
    } else {
      await this.store.reschedule(event, new Date(this.now().getTime() + Math.min(60000, 5000 * 2 ** Math.max(0, event.attempts - 1))), reason);
    }
  }
}
