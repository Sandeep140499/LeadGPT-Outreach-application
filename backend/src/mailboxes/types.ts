export type MailboxStatus = "connected" | "needs_reauth" | "disconnecting" | "disconnected";

export interface GrantDetails {
  id: string;
  email: string;
  provider: string;
  grantStatus: "valid" | "invalid";
  blocked: boolean;
  scopes: string[];
}

export interface MailboxRecord {
  id: string;
  grantId: string;
  email: string;
  provider: string;
  status: MailboxStatus;
  revision: string;
  connectedAt: Date;
  lastCheckedAt: Date;
  scopes: string[];
}

export interface OAuthAttempt {
  stateHash: string;
  bindingHash: string;
  sessionId: string;
  expiresAt: Date;
}

export interface OAuthStateStore {
  create(attempt: OAuthAttempt): Promise<void>;
  consume(stateHash: string, bindingHash: string, sessionId: string, now: Date): Promise<boolean>;
}

export interface MailboxStore {
  list(): Promise<MailboxRecord[]>;
  find(id: string): Promise<MailboxRecord | null>;
  saveConnected(grant: GrantDetails): Promise<MailboxRecord>;
  setStatus(id: string, revision: string, status: MailboxStatus): Promise<MailboxRecord | null>;
}

export interface MailboxProvider {
  authorizationUrl(state: string, loginHint?: string): string;
  exchangeCode(code: string): Promise<string>;
  getGrant(id: string): Promise<GrantDetails>;
  revokeGrant(id: string): Promise<void>;
}

export interface MailboxServices {
  provider: MailboxProvider | null;
  states: OAuthStateStore;
  mailboxes: MailboxStore;
}

export function publicMailbox(record: MailboxRecord) {
  return {
    id: record.id,
    email: record.email,
    provider: record.provider,
    status: record.status,
    connectedAt: record.connectedAt.toISOString(),
    lastCheckedAt: record.lastCheckedAt.toISOString(),
  };
}
