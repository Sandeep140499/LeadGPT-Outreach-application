export const CLASSIFICATIONS = ["INTERESTED", "NOT_INTERESTED", "OOO_AUTOMATED", "OTHER"] as const;
export type Classification = typeof CLASSIFICATIONS[number];
export interface MessageAddress { email: string; name: string; }
export interface MessageHeader { name: string; value: string; }
export interface IncomingMessage {
  grantId: string; messageId: string; threadId: string | null; replyToMessageId: string | null;
  from: MessageAddress[]; to: MessageAddress[]; subject: string; bodyText: string;
  headers: MessageHeader[]; receivedAt: Date; hasFullBody: boolean; truncated: boolean;
}
export interface Notification { eventId: string; type: string; message: IncomingMessage; }
export interface MatchJob {
  id: string; campaignId: string; prospectId: string; mailboxId: string;
  mailboxEmail: string; recipient: string; messageId: string | null;
  threadId: string | null; rfcMessageId: string | null; completedAt: Date | null;
}
export type ReplyMatch = { kind: "matched"; job: MatchJob } | { kind: "none" | "ambiguous" | "wait"; reason: string };
export type EventStatus = "pending" | "processing" | "retry" | "done" | "ignored" | "review" | "failed";
export interface IncomingEvent {
  id: string; eventId: string; type: string; message: IncomingMessage;
  status: EventStatus; attempts: number; dueAt: Date; claimToken: string | null;
  campaignId: string | null; prospectId: string | null; jobId: string | null;
  classification: Classification; blocksSending: boolean; lastError: string | null;
}
export interface ReplyReader { getMessage(grantId: string, messageId: string): Promise<IncomingMessage>; }
export interface InboxReply {
  id: string; campaignId: string; campaignName: string; prospectId: string;
  sender: string; senderName: string; mailboxEmail: string; subject: string;
  bodyText: string; classification: Classification; receivedAt: string;
}
export interface InboxEventSummary { id: string; status: EventStatus; subject: string; lastError: string | null; blocksSending: boolean; matched: boolean; updatedAt: string; }
export interface InboxStatus {
  pending: number; needsReview: number; blocked: number;
  lastReceivedAt: string | null; lastMatchedAt: string | null;
  events: InboxEventSummary[];
}
export interface DashboardTotals {
  prospects: number; sent: number; replies: number; interested: number;
  failed: number; activeCampaigns: number; simulated: number; unconfirmed: number;
}
export interface ReplyQueries {
  inbox(page: number, limit: number): Promise<{ replies: InboxReply[]; total: number }>;
  status(): Promise<InboxStatus>;
  dashboard(): Promise<DashboardTotals>;
  retryEvent(id: string, now: Date): Promise<boolean>;
  dismissEvent(id: string, now: Date): Promise<boolean>;
}
export interface ReplyStore extends ReplyQueries {
  intake(notification: Notification, now: Date): Promise<{ event: IncomingEvent; duplicate: boolean }>;
  match(message: IncomingMessage): Promise<ReplyMatch>;
  bind(id: string, job: MatchJob, now: Date): Promise<IncomingEvent>;
  applyStop(id: string, now: Date): Promise<void>;
  updateContent(event: IncomingEvent, message: IncomingMessage, classification: Classification): Promise<void>;
  repairStops(now: Date): Promise<void>;
  claim(now: Date): Promise<IncomingEvent | null>;
  finish(event: IncomingEvent, status: EventStatus, reason: string | null, blocksSending: boolean, now: Date): Promise<void>;
  reschedule(event: IncomingEvent, dueAt: Date, reason: string): Promise<void>;
}
export interface ReplyServices {
  secret: string | null; publicApiUrl: string | null;
  accept: (notification: Notification) => Promise<{ duplicate: boolean; matched: boolean }>;
  queries: ReplyQueries;
}
