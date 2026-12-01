import assert from "node:assert/strict";
import { test } from "node:test";
import bcrypt from "bcryptjs";
import request from "supertest";
import { createApp } from "../src/app.js";
import type { AuthConfig } from "../src/config.js";
import type { OperatorCredentials, OperatorStore } from "../src/operator-store.js";
import { MemorySessions, createFixture, fixturePassword } from "./helpers.js";

const token = "12".repeat(32);
const password = "Registration-fixture-1234";
class MemoryOperators implements OperatorStore {
  value: OperatorCredentials | null = null;
  async find() { return this.value ? structuredClone(this.value) : null; }
  async createFirst(value: OperatorCredentials) {
    if (this.value) return false;
    this.value = structuredClone(value); return true;
  }
}
function fresh(registrationToken: string | null = token) {
  const config: AuthConfig = { operatorEmail: null, operatorPasswordHash: null, jwtSecret: "ab".repeat(32), frontendOrigin: "http://localhost:5173", secureCookies: false, authMode: "database", registrationToken, apiOrigin: "http://localhost:4000", docsEnabled: true };
  const sessions = new MemorySessions(); const operators = new MemoryOperators();
  const app = createApp(config, sessions, async () => {}, undefined, undefined, undefined, undefined, operators);
  return { app, config, sessions, operators };
}

test("legacy operator keeps its existing login and cannot register a replacement", async () => {
  const fixture = await createFixture();
  const status = await request(fixture.app).get("/api/auth/registration").expect(200);
  assert.deepEqual(status.body, { singleOperator: true, configured: true, registrationEnabled: false, authMode: "environment" });
  await request(fixture.app).post("/api/auth/register").send({ email: "replacement@controlled.test", password }).expect(409);
  await request(fixture.app).post("/api/auth/login").send({ email: fixture.config.operatorEmail, password: fixturePassword }).expect(200);
});
test("fresh registration hashes a chosen password, closes registration and supports login/logout", async () => {
  const f = fresh(); const email = "fresh-owner@controlled.test";
  assert.equal((await request(f.app).get("/api/auth/registration")).body.registrationEnabled, true);
  await request(f.app).post("/api/auth/login").send({ email, password }).expect(503);
  const registered = await request(f.app).post("/api/auth/register").set("Origin", f.config.apiOrigin!).set("X-Operator-Setup-Token", token).send({ email: " FRESH-OWNER@controlled.test ", password }).expect(201);
  assert.deepEqual(registered.body, { user: { email } });
  assert.equal(registered.headers["set-cookie"], undefined);
  assert.notEqual(f.operators.value!.passwordHash, password);
  assert.equal(await bcrypt.compare(password, f.operators.value!.passwordHash), true);
  assert.equal((await request(f.app).get("/api/auth/registration")).body.registrationEnabled, false);
  await request(f.app).post("/api/auth/register").set("X-Operator-Setup-Token", token).send({ email: "other@controlled.test", password }).expect(409);
  const agent = request.agent(f.app);
  const login = await agent.post("/api/auth/login").set("Origin", f.config.apiOrigin!).send({ email, password }).expect(200);
  assert.match(String(login.headers["set-cookie"]), /HttpOnly/);
  const copiedCookie = String(login.headers["set-cookie"]).split(";")[0]!;
  assert.deepEqual((await agent.get("/api/auth/me").expect(200)).body, { user: { email } });
  await agent.post("/api/auth/logout").set("Origin", f.config.apiOrigin!).expect(204);
  await request(f.app).get("/api/auth/me").set("Cookie", copiedCookie).expect(401);
});
test("registration requires its private token, validates input and does not leak credentials", async () => {
  const f = fresh(); const payload = { email: "owner@controlled.test", password };
  await request(f.app).post("/api/auth/register").send(payload).expect(403);
  await request(f.app).post("/api/auth/register").set("X-Operator-Setup-Token", "wrong").send(payload).expect(403);
  for (const value of [{ ...payload, password: "short" }, { ...payload, password: "界".repeat(25) }, { ...payload, email: "invalid" }, { ...payload, role: "admin" }]) {
    await request(f.app).post("/api/auth/register").set("X-Operator-Setup-Token", token).send(value).expect(400);
  }
  assert.equal(f.operators.value, null);
  const publicStatus = await request(f.app).get("/api/auth/registration").expect(200);
  assert.equal(JSON.stringify(publicStatus.body).includes(token), false);
  const schema = await request(f.app).get("/api/openapi.json").expect(200);
  assert.equal(JSON.stringify(schema.body).includes(token), false);
  assert.equal(JSON.stringify(schema.body).includes(f.config.jwtSecret), false);
});
test("two concurrent registrations create exactly one operator", async () => {
  const f = fresh();
  const results = await Promise.all(["one", "two"].map(name => request(f.app).post("/api/auth/register").set("X-Operator-Setup-Token", token).send({ email: name + "@controlled.test", password })));
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  assert.equal(f.operators.value!.email, results.find(result => result.status === 201)!.body.user.email);
});
test("stored operator can log in after removing the setup token", async () => {
  const f = fresh(); await f.operators.createFirst({ email: "owner@controlled.test", passwordHash: await bcrypt.hash(password, 12) });
  const restarted = createApp({ ...f.config, registrationToken: null }, f.sessions, async () => {}, undefined, undefined, undefined, undefined, f.operators);
  await request(restarted).post("/api/auth/login").send({ email: "owner@controlled.test", password }).expect(200);
  await request(restarted).post("/api/auth/register").send({}).expect(409);
});
test("unconfigured fresh registration returns unavailable without creating an account", async () => {
  const f = fresh(null);
  assert.equal((await request(f.app).get("/api/auth/registration")).body.registrationEnabled, false);
  await request(f.app).post("/api/auth/register").send({ email: "owner@controlled.test", password }).expect(503);
});
test("Swagger API origin is explicitly trusted while unrelated browser origins remain blocked", async () => {
  const f = fresh();
  await request(f.app).post("/api/auth/register").set("Origin", "https://untrusted.example").set("X-Operator-Setup-Token", token).send({ email: "owner@controlled.test", password }).expect(403);
  await request(f.app).post("/api/auth/register").set("Origin", f.config.apiOrigin!).set("X-Operator-Setup-Token", token).send({ email: "owner@controlled.test", password }).expect(201);
  const disabled = createApp({ ...f.config, docsEnabled: false }, f.sessions, async () => {}, undefined, undefined, undefined, undefined, f.operators);
  await request(disabled).post("/api/auth/login").set("Origin", f.config.apiOrigin!).send({ email: "owner@controlled.test", password }).expect(403);
  await request(disabled).post("/api/auth/login").set("Origin", f.config.frontendOrigin).send({ email: "owner@controlled.test", password }).expect(200);
});
