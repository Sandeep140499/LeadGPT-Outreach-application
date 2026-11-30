import type { NylasConfig } from "../config.js";
import { normalizeMessage } from "./message.js";
import type { ReplyReader } from "./types.js";

export class NylasReplyReader implements ReplyReader {
  constructor(private readonly config: NylasConfig, private readonly fetcher: typeof fetch = fetch) {}
  async getMessage(grantId: string, messageId: string) {
    const response = await this.fetcher(this.config.apiUri + "/v3/grants/" + encodeURIComponent(grantId) + "/messages/" + encodeURIComponent(messageId) + "?fields=include_headers", {
      headers: { Authorization: "Bearer " + this.config.apiKey, Accept: "application/json" }, signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error("Message lookup failed (HTTP " + response.status + ")");
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || !("data" in body)) throw new Error("Invalid message lookup response");
    const message = normalizeMessage(body.data, grantId);
    if (message.grantId !== grantId || message.messageId !== messageId) throw new Error("Message identity did not match the requested mailbox");
    return message;
  }
}
