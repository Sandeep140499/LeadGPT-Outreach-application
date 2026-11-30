import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import request from "supertest";
import { createApp } from "../src/app.js";
import type { SessionStore, StoredSession } from "../src/auth.js";
import type { AuthConfig } from "../src/config.js";
import { MemoryCampaigns } from "./campaign-memory.js";
import type {
  GrantDetails, MailboxProvider, MailboxRecord, MailboxStatus, MailboxStore,
  OAuthAttempt, OAuthStateStore,
} from "../src/mailboxes/types.js";

export const fixturePassword = "Fixture-password-1234";
const passwordHash = bcrypt.hash(fixturePassword, 12);

export class MemorySessions implements SessionStore {
  entries = new Map<string, Date>();
  async create(session: StoredSession) { this.entries.set(session.id, session.expiresAt); }
  async isActive(id: string, now: Date) {
    const expiry = this.entries.get(id);
    return expiry !== undefined && expiry > now;
  }
  async remove(id: string) { this.entries.delete(id); }
}

export class MemoryStates implements OAuthStateStore {
  entries = new Map<string, OAuthAttempt>();
  async create(attempt: OAuthAttempt) { this.entries.set(attempt.stateHash, structuredClone(attempt)); }
  async consume(stateHash: string, bindingHash: string, sessionId: string, now: Date) {
    const value = this.entries.get(stateHash);
    if (!value || value.bindingHash !== bindingHash || value.sessionId !== sessionId || value.expiresAt <= now) return false;
    this.entries.delete(stateHash);
    return true;
  }
}

export class MemoryMailboxes implements MailboxStore {
  entries = new Map<string, MailboxRecord>();
  nextId = 1;
  async list() {
    return [...this.entries.values()].filter(value => value.status !== "disconnected").map(value => structuredClone(value));
  }
  async find(id: string) { return structuredClone(this.entries.get(id) ?? null); }
  async saveConnected(grant: GrantDetails) {
    const existing = [...this.entries.values()].find(value => value.grantId === grant.id);
    if (existing && ["disconnecting", "disconnected"].includes(existing.status)) throw new Error("Disconnect in progress");
    const row: MailboxRecord = {
      id: existing?.id ?? (this.nextId++).toString(16).padStart(24, "0"),
      grantId: grant.id, email: grant.email, provider: grant.provider, status: "connected",
      revision: randomUUID(), connectedAt: new Date(), lastCheckedAt: new Date(), scopes: [...grant.scopes],
    };
    this.entries.set(row.id, row);
    return structuredClone(row);
  }
  async setStatus(id: string, revision: string, status: MailboxStatus) {
    const current = this.entries.get(id);
    if (!current || current.revision !== revision) return null;
    const updated = { ...current, status, revision: randomUUID(), lastCheckedAt: new Date() };
    this.entries.set(id, updated);
    return structuredClone(updated);
  }
}

export class FakeNylas implements MailboxProvider {
  exchangeCount = 0;
  revokeCount = 0;
  grant: GrantDetails = {
    id: "grant-test-001", email: "sender@example.com", provider: "google",
    grantStatus: "valid", blocked: false, scopes: ["email.read", "email.send"],
  };
  authorizationUrl(state: string, loginHint?: string) {
    const url = new URL("https://api.us.nylas.com/v3/connect/auth");
    url.searchParams.set("client_id", "fixture-client");
    url.searchParams.set("redirect_uri", "http://localhost:4000/api/mailboxes/nylas/callback");
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", state);
    if (loginHint) url.searchParams.set("login_hint", loginHint);
    return url.toString();
  }
  async exchangeCode(_code: string) { this.exchangeCount++; return this.grant.id; }
  async getGrant(_id: string) { return structuredClone(this.grant); }
  async revokeGrant(_id: string) { this.revokeCount++; }
}

export async function createFixture(provider: MailboxProvider | null = new FakeNylas()) {
  const config: AuthConfig = {
    operatorEmail: "operator@example.com", operatorPasswordHash: await passwordHash,
    jwtSecret: "ab".repeat(32), frontendOrigin: "http://localhost:5173", secureCookies: false,
  };
  const sessions = new MemorySessions();
  const states = new MemoryStates();
  const mailboxes = new MemoryMailboxes();
  const campaigns = new MemoryCampaigns();
  const app = createApp(config, sessions, async () => {}, { provider, states, mailboxes }, { store: campaigns, mailboxes });
  async function loggedIn() {
    const agent = request.agent(app);
    await agent.post("/api/auth/login").send({ email: config.operatorEmail, password: fixturePassword }).expect(200);
    return agent;
  }
  return { app, config, sessions, states, mailboxes, campaigns, provider, loggedIn };
}
