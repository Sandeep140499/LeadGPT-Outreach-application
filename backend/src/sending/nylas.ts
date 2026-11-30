import type { NylasConfig } from "../config.js";
import type { SendPayload, SendProvider, SendResult } from "./types.js";

export class SendFailure extends Error {
  constructor(
    message: string,
    readonly kind: "rejected" | "rate_limited" | "ambiguous",
    readonly retryAfterMs = 0,
    readonly status = 0,
    readonly requestId?: string,
  ) { super(message); this.name = "SendFailure"; }
}

export function htmlBody(text: string) {
  const escaped = text.replace(/[&<>"']/g, value => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[value]!);
  return "<div>" + escaped.replace(/\r\n|\r|\n/g, "<br>") + "</div>";
}

function retryDelay(value: string | null) {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 7 * 86400000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.min(date - Date.now(), 7 * 86400000)) : 0;
}

export class NylasSender implements SendProvider {
  constructor(private readonly config: NylasConfig, private readonly fetcher: typeof fetch = fetch) {}

  async send(grantId: string, payload: SendPayload, key: string): Promise<SendResult> {
    let response: Response;
    try {
      response = await this.fetcher(this.config.apiUri + "/v3/grants/" + encodeURIComponent(grantId) + "/messages/send?fields=include_basic_headers", {
        method: "POST",
        headers: { Authorization: "Bearer " + this.config.apiKey, "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new SendFailure("No confirmed send response; retry uses the same provider key", "ambiguous");
    }
    let body: Record<string, unknown> = {};
    try {
      const parsed: unknown = await response.json();
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
    } catch { /* A missing response body cannot confirm whether a send happened. */ }
    const requestId = typeof body.request_id === "string" ? body.request_id : undefined;
    if (response.status === 429) {
      throw new SendFailure("Provider rate limit; retry after backoff with a fresh key", "rate_limited", retryDelay(response.headers.get("Retry-After")), 429, requestId);
    }
    if ([400, 401, 403, 404].includes(response.status)) {
      throw new SendFailure("Send rejected (HTTP " + response.status + "); check mailbox access and message settings", "rejected", 0, response.status, requestId);
    }
    if (response.status !== 200) {
      throw new SendFailure("Send outcome unconfirmed (HTTP " + response.status + "); retry keeps the original key", "ambiguous", 0, response.status, requestId);
    }
    const data = body.data && typeof body.data === "object" ? body.data as Record<string, unknown> : {};
    if (typeof data.id !== "string" || !data.id || typeof data.thread_id !== "string" || !data.thread_id) {
      throw new SendFailure("Provider returned no usable message/thread IDs; outcome needs confirmation", "ambiguous", 0, response.status, requestId);
    }
    let rfcMessageId: string | undefined;
    if (Array.isArray(data.headers)) {
      for (const header of data.headers) {
        if (header && typeof header === "object" && typeof header.name === "string" &&
          header.name.toLowerCase() === "message-id" && typeof header.value === "string") rfcMessageId = header.value;
      }
    }
    const sentAt = typeof data.date === "number" && Number.isFinite(data.date) && data.date > 0 && data.date * 1000 <= Date.now() + 300000 ? new Date(data.date * 1000) : undefined;
    return { messageId: data.id, threadId: data.thread_id, rfcMessageId, requestId, ...(sentAt ? { sentAt } : {}) };
  }
}
