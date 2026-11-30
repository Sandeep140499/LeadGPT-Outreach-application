import assert from "node:assert/strict";
import { before, test } from "node:test";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import request from "supertest";
import { createApp } from "../src/app.js";
import { SESSION_COOKIE, type SessionStore, type StoredSession } from "../src/auth.js";
import type { AuthConfig } from "../src/config.js";

class MemorySessions implements SessionStore {
  readonly entries = new Map<string, Date>();
  async create(session: StoredSession) { this.entries.set(session.id, session.expiresAt); }
  async isActive(id: string, now: Date) {
    const expiry = this.entries.get(id);
    return expiry !== undefined && expiry > now;
  }
  async remove(id: string) { this.entries.delete(id); }
}

const password = "Test-only-password-123";
let config: AuthConfig;

before(async () => {
  config = {
    operatorEmail: "operator@example.com",
    operatorPasswordHash: await bcrypt.hash(password, 12),
    jwtSecret: "ab".repeat(32),
    frontendOrigin: "http://localhost:5173",
    secureCookies: false,
  };
});

function fixture() {
  const sessions = new MemorySessions();
  return { sessions, app: createApp(config, sessions, async () => {}) };
}

function cookieFrom(response: { headers: Record<string, unknown> }) {
  const cookies = response.headers["set-cookie"];
  assert.ok(Array.isArray(cookies) && typeof cookies[0] === "string");
  return cookies[0].split(";")[0] as string;
}

test("health is public; private routes require authentication", async () => {
  const { app } = fixture();
  await request(app).get("/api/health").expect(200);
  await request(app).get("/api/auth/me").expect(401);
  await request(app).get("/api/protected").expect(401);
});

test("database failure is reported as unavailable", async () => {
  const app = createApp(config, new MemorySessions(), async () => { throw new Error("offline"); });
  const result = await request(app).get("/api/health").expect(503);
  assert.equal(result.body.database, "unavailable");
});

test("wrong credentials create no session and return a generic error", async () => {
  const { app, sessions } = fixture();
  const wrongPassword = await request(app).post("/api/auth/login")
    .send({ email: config.operatorEmail, password: "wrong-password" }).expect(401);
  const wrongEmail = await request(app).post("/api/auth/login")
    .send({ email: "someone@example.com", password }).expect(401);
  assert.deepEqual(wrongPassword.body, wrongEmail.body);
  assert.equal(sessions.entries.size, 0);
});

test("invalid body and passwords over 72 UTF-8 bytes are rejected", async () => {
  const { app } = fixture();
  await request(app).post("/api/auth/login").send({ email: config.operatorEmail, password: 123 }).expect(400);
  await request(app).post("/api/auth/login").send({ email: config.operatorEmail, password: "界".repeat(25) }).expect(400);
});

test("login gives an HttpOnly cookie and access to private routes", async () => {
  const { app, sessions } = fixture();
  const login = await request(app).post("/api/auth/login")
    .set("Origin", config.frontendOrigin)
    .send({ email: " OPERATOR@example.com ", password }).expect(200);
  const cookie = cookieFrom(login);
  const headers = String(login.headers["set-cookie"]);
  assert.match(headers, /HttpOnly/);
  assert.match(headers, /SameSite=Lax/);
  assert.equal(login.body.user.email, config.operatorEmail);
  assert.equal(login.body.token, undefined);
  assert.equal(sessions.entries.size, 1);
  await request(app).get("/api/auth/me").set("Cookie", cookie).expect(200);
  await request(app).get("/api/protected").set("Cookie", cookie).expect(200);
});

test("logout revokes the server session, including a copied old cookie", async () => {
  const { app, sessions } = fixture();
  const login = await request(app).post("/api/auth/login")
    .send({ email: config.operatorEmail, password }).expect(200);
  const cookie = cookieFrom(login);
  await request(app).post("/api/auth/logout").set("Cookie", cookie).expect(204);
  assert.equal(sessions.entries.size, 0);
  await request(app).get("/api/protected").set("Cookie", cookie).expect(401);
});

test("a tampered signature is rejected", async () => {
  const { app } = fixture();
  const login = await request(app).post("/api/auth/login")
    .send({ email: config.operatorEmail, password }).expect(200);
  const cookie = cookieFrom(login);
  const [name, token] = cookie.split("=");
  const parts = token!.split(".");
  parts[1] = Buffer.from(JSON.stringify({ sub: "attacker" })).toString("base64url");
  await request(app).get("/api/protected").set("Cookie", name + "=" + parts.join(".")).expect(401);
});

test("expired tokens are rejected even if a session record remains", async () => {
  const { app, sessions } = fixture();
  const id = "expired-test";
  await sessions.create({ id, expiresAt: new Date(Date.now() + 60000) });
  const token = jwt.sign({}, config.jwtSecret, {
    algorithm: "HS256", issuer: "leadgpt-outreach", audience: "leadgpt-operator",
    subject: "operator", jwtid: id, expiresIn: -1,
  });
  await request(app).get("/api/protected").set("Cookie", SESSION_COOKIE + "=" + token).expect(401);
});

test("browser writes from other origins are rejected", async () => {
  const { app, sessions } = fixture();
  await request(app).post("/api/auth/login").set("Origin", "https://other.example")
    .send({ email: config.operatorEmail, password }).expect(403);
  assert.equal(sessions.entries.size, 0);
});

test("the login endpoint limits repeated failed attempts", async () => {
  const { app } = fixture();
  for (let i = 0; i < 10; i++) {
    await request(app).post("/api/auth/login").send({}).expect(400);
  }
  await request(app).post("/api/auth/login").send({}).expect(429);
});
