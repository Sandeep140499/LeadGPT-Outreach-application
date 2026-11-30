import { convert } from "html-to-text";
import type { IncomingMessage, MessageAddress, MessageHeader, Notification } from "./types.js";

const text = (value: unknown, length: number) => typeof value === "string" ? value.slice(0, length) : "";
function addresses(value: unknown): MessageAddress[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 50).flatMap((entry: unknown) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    const email = text(row.email, 320).trim().toLowerCase();
    return email && !/[\r\n\x00]/.test(email) ? [{ email, name: text(row.name, 200) }] : [];
  });
}
function headers(value: unknown): MessageHeader[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 200).flatMap((entry: unknown) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    return typeof row.name === "string" && typeof row.value === "string" ? [{ name: row.name.slice(0, 120), value: row.value.slice(0, 8192) }] : [];
  });
}
export function replyText(body: string) {
  const converted = convert(body.slice(0, 1000000), {
    wordwrap: false,
    selectors: [{ selector: "blockquote", format: "skip" }, { selector: ".gmail_quote", format: "skip" }, { selector: "img", format: "skip" }, { selector: "a", options: { ignoreHref: true } }],
  });
  const lines: string[] = [];
  for (const line of converted.split(/\r?\n/)) {
    if (/^\s*>/.test(line) || /^\s*On .{1,200}wrote:\s*$/i.test(line) || /^\s*-{2,}\s*Original Message\s*-{2,}/i.test(line)) break;
    lines.push(line);
  }
  return lines.join("\n").trim().slice(0, 100000);
}
export function normalizeMessage(value: unknown, fallbackGrant?: string, now = new Date(), truncated = false): IncomingMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Message object is missing");
  const row = value as Record<string, unknown>;
  const grantId = text(row.grant_id, 512) || fallbackGrant || "";
  const messageId = text(row.id, 2048);
  if (!grantId || !messageId || /[\x00-\x1f]/.test(grantId + messageId)) throw new Error("Message and grant identifiers are required");
  const hasFullBody = typeof row.body === "string" && !truncated;
  const body = text(row.body, 1000000) || text(row.snippet, 100000);
  const stamp = typeof row.date === "number" && Number.isFinite(row.date) && row.date > 0 && row.date * 1000 <= now.getTime() + 86400000 ? new Date(row.date * 1000) : now;
  return {
    grantId, messageId, threadId: text(row.thread_id, 2048) || null,
    replyToMessageId: text(row.reply_to_message_id, 2048) || null,
    from: addresses(row.from), to: addresses(row.to), subject: text(row.subject, 2000),
    bodyText: replyText(body), headers: headers(row.headers), receivedAt: stamp, hasFullBody, truncated,
  };
}
export function parseNotification(value: unknown, now = new Date()): Notification | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid notification");
  const row = value as Record<string, unknown>;
  const type = text(row.type, 120);
  if (!["message.created", "message.updated", "message.created.truncated", "message.updated.truncated"].includes(type)) return null;
  const data = row.data && typeof row.data === "object" ? row.data as Record<string, unknown> : {};
  return { eventId: text(row.id, 512), type, message: normalizeMessage(data.object, text(data.grant_id, 512), now, type.endsWith(".truncated")) };
}
export function canonicalEmail(value: string) {
  const normalized = value.trim().toLowerCase(); const position = normalized.lastIndexOf("@");
  if (position < 0) return normalized;
  const local = normalized.slice(0, position); const domain = normalized.slice(position + 1);
  return domain === "gmail.com" || domain === "googlemail.com" ? local.split("+")[0]!.replaceAll(".", "") + "@gmail.com" : normalized;
}
export function headerValue(message: IncomingMessage, name: string) {
  return message.headers.filter(header => header.name.toLowerCase() === name.toLowerCase()).map(header => header.value).join(" ");
}
export function rfcIds(value: string) {
  const bracketed = [...value.matchAll(/<([^<>\s]+)>/g)].map(match => match[1]!);
  return bracketed.length ? bracketed : value.trim().split(/\s+/).filter(entry => entry.includes("@"));
}
export function referenceIds(message: IncomingMessage) {
  return { direct: rfcIds(headerValue(message, "in-reply-to")), references: rfcIds(headerValue(message, "references")).reverse() };
}
