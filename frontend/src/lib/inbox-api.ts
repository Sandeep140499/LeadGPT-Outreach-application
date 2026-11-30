import { ApiError, apiRequest } from "./api";

export type Classification = "INTERESTED" | "NOT_INTERESTED" | "OOO_AUTOMATED" | "OTHER";
export interface DashboardTotals { prospects: number; sent: number; replies: number; interested: number; failed: number; activeCampaigns: number; simulated: number; unconfirmed: number; }
export interface InboxReply { id: string; campaignId: string; campaignName: string; prospectId: string; sender: string; senderName: string; mailboxEmail: string; subject: string; bodyText: string; classification: Classification; receivedAt: string; }
export interface InboxPage { replies: InboxReply[]; total: number; page: number; limit: number; }
export interface InboxEvent { id: string; status: string; subject: string; lastError: string | null; blocksSending: boolean; matched: boolean; updatedAt: string; }
export interface InboxStatus { configured: boolean; endpoint: string | null; pending: number; needsReview: number; blocked: number; lastReceivedAt: string | null; lastMatchedAt: string | null; events: InboxEvent[]; }

function fail(): never { throw new ApiError(0, "We could not read the inbox response. Please reload."); }
function obj(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : fail(); }
function str(value: unknown) { return typeof value === "string" ? value : fail(); }
function num(value: unknown) { return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : fail(); }
function bool(value: unknown) { return typeof value === "boolean" ? value : fail(); }
function nullable(value: unknown) { return value === null ? null : str(value); }
export async function getDashboard(signal?: AbortSignal): Promise<DashboardTotals> {
  const row = obj(obj(await apiRequest("/dashboard", { signal })).totals);
  return { prospects: num(row.prospects), sent: num(row.sent), replies: num(row.replies), interested: num(row.interested), failed: num(row.failed), activeCampaigns: num(row.activeCampaigns), simulated: num(row.simulated), unconfirmed: num(row.unconfirmed) };
}
export async function getInbox(page: number, signal?: AbortSignal): Promise<InboxPage> {
  const row = obj(await apiRequest("/inbox?page=" + page + "&limit=20", { signal }));
  if (!Array.isArray(row.replies)) fail();
  return { total: num(row.total), page: num(row.page), limit: num(row.limit), replies: row.replies.map(value => {
    const reply = obj(value); const classification = str(reply.classification) as Classification;
    if (!["INTERESTED", "NOT_INTERESTED", "OOO_AUTOMATED", "OTHER"].includes(classification)) fail();
    return { id: str(reply.id), campaignId: str(reply.campaignId), campaignName: str(reply.campaignName), prospectId: str(reply.prospectId), sender: str(reply.sender), senderName: str(reply.senderName), mailboxEmail: str(reply.mailboxEmail), subject: str(reply.subject), bodyText: str(reply.bodyText), classification, receivedAt: str(reply.receivedAt) };
  }) };
}
export async function getInboxStatus(signal?: AbortSignal): Promise<InboxStatus> {
  const row = obj(await apiRequest("/inbox/status", { signal }));
  if (!Array.isArray(row.events)) fail();
  return { configured: bool(row.configured), endpoint: nullable(row.endpoint), pending: num(row.pending), needsReview: num(row.needsReview), blocked: num(row.blocked), lastReceivedAt: nullable(row.lastReceivedAt), lastMatchedAt: nullable(row.lastMatchedAt), events: row.events.map(value => { const event = obj(value); return { id: str(event.id), status: str(event.status), subject: str(event.subject), lastError: nullable(event.lastError), blocksSending: bool(event.blocksSending), matched: bool(event.matched), updatedAt: str(event.updatedAt) }; }) };
}
export async function reviewInboxEvent(id: string, action: "retry" | "dismiss") {
  await apiRequest("/inbox/events/" + encodeURIComponent(id) + "/" + action, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action === "dismiss" ? { confirmUnrelated: true } : {}) });
}
