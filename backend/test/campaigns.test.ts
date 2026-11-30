import assert from "node:assert/strict";
import { test } from "node:test";
import request from "supertest";
import { createFixture, FakeNylas } from "./helpers.js";
import { DEFAULT_STEPS } from "../src/campaigns/default-steps.js";

const header = "firstName,lastName,email,company,title\n";
const csv = header + "Aisha,Khan,aisha@controlled.dev,Northwind,Founder\n";

async function fixture() {
  const provider = new FakeNylas();
  const value = await createFixture(provider);
  const mailbox = await value.mailboxes.saveConnected(provider.grant);
  const agent = await value.loggedIn();
  const input = { name: "Controlled outreach", mailboxId: mailbox.id, steps: structuredClone(DEFAULT_STEPS) };
  return { ...value, mailbox, agent, input };
}

test("campaign endpoints require authentication", async () => {
  const value = await fixture();
  await request(value.app).get("/api/campaigns").expect(401);
  await request(value.app).post("/api/campaigns").send(value.input).expect(401);
});

test("campaign creation requires a connected mailbox and at least two ordered steps", async () => {
  const value = await fixture();
  await value.agent.post("/api/campaigns").send({ ...value.input, steps: [value.input.steps[0]] }).expect(400);
  await value.agent.post("/api/campaigns").send({ ...value.input, steps: [
    { ...value.input.steps[0], delayMinutes: 5 }, ...value.input.steps.slice(1),
  ] }).expect(400);
  await value.mailboxes.setStatus(value.mailbox.id, value.mailbox.revision, "disconnected");
  await value.agent.post("/api/campaigns").send(value.input).expect(409);
});

test("unsupported variables and subject line breaks are rejected", async () => {
  const value = await fixture();
  const unknown = structuredClone(value.input);
  unknown.steps[0]!.subject = "{{JWT_SECRET}}";
  await value.agent.post("/api/campaigns").send(unknown).expect(400);
  unknown.steps[0]!.subject = "Hello\r\nBcc: other";
  await value.agent.post("/api/campaigns").send(unknown).expect(400);
});

test("a campaign is saved as a draft with lightweight list summaries", async () => {
  const value = await fixture();
  const created = await value.agent.post("/api/campaigns").send(value.input).expect(201);
  assert.equal(created.body.campaign.status, "draft");
  assert.equal(created.body.campaign.steps.length, 3);
  const listed = await value.agent.get("/api/campaigns").expect(200);
  assert.equal(listed.body.campaigns[0].stepCount, 3);
  assert.equal(listed.body.campaigns[0].steps, undefined);
});

test("draft revisions prevent lost edits and active campaigns cannot be edited", async () => {
  const value = await fixture();
  const created = (await value.agent.post("/api/campaigns").send(value.input).expect(201)).body.campaign;
  const patch = { ...value.input, name: "Updated name", revision: created.revision };
  await value.agent.patch("/api/campaigns/" + created.id).send(patch).expect(200);
  await value.agent.patch("/api/campaigns/" + created.id).send(patch).expect(409);
  value.campaigns.campaigns.get(created.id)!.status = "active";
  const current = value.campaigns.campaigns.get(created.id)!;
  await value.agent.patch("/api/campaigns/" + created.id).send({ ...patch, revision: current.revision }).expect(409);
});

test("CSV import requires explicit controlled-address confirmation", async () => {
  const value = await fixture();
  const created = (await value.agent.post("/api/campaigns").send(value.input).expect(201)).body.campaign;
  await value.agent.post("/api/campaigns/" + created.id + "/prospects/import")
    .send({ csv, controlledAddressesConfirmed: false }).expect(400);
  assert.equal(await value.campaigns.countProspects(created.id), 0);
});

test("repeated imports do not duplicate contacts or overwrite original fields", async () => {
  const value = await fixture();
  const created = (await value.agent.post("/api/campaigns").send(value.input).expect(201)).body.campaign;
  const path = "/api/campaigns/" + created.id + "/prospects/import";
  const first = await value.agent.post(path).send({ csv, controlledAddressesConfirmed: true }).expect(200);
  assert.equal(first.body.report.importedCount, 1);
  const second = await value.agent.post(path).send({
    csv: csv.replace("Aisha", "Changed"), controlledAddressesConfirmed: true,
  }).expect(200);
  assert.equal(second.body.report.duplicateCount, 1);
  const rows = await value.agent.get("/api/campaigns/" + created.id + "/prospects").expect(200);
  assert.equal(rows.body.total, 1);
  assert.equal(rows.body.prospects[0].firstName, "Aisha");
  assert.equal(rows.body.prospects[0].currentStep, 0);
  assert.equal(rows.body.prospects[0].status, "pending");
});

test("concurrent duplicate imports keep one prospect per campaign and email", async () => {
  const value = await fixture();
  const created = (await value.agent.post("/api/campaigns").send(value.input).expect(201)).body.campaign;
  const path = "/api/campaigns/" + created.id + "/prospects/import";
  const responses = await Promise.all([
    value.agent.post(path).send({ csv, controlledAddressesConfirmed: true }),
    value.agent.post(path).send({ csv, controlledAddressesConfirmed: true }),
  ]);
  assert.ok(responses.every(response => response.status === 200));
  assert.equal(await value.campaigns.countProspects(created.id), 1);
  assert.equal(responses.reduce((sum, response) => sum + response.body.report.importedCount, 0), 1);
});

test("imports reject active campaigns", async () => {
  const value = await fixture();
  const created = (await value.agent.post("/api/campaigns").send(value.input).expect(201)).body.campaign;
  value.campaigns.campaigns.get(created.id)!.status = "active";
  await value.agent.post("/api/campaigns/" + created.id + "/prospects/import")
    .send({ csv, controlledAddressesConfirmed: true }).expect(409);
});

test("preview substitutes imported data and scopes prospect IDs to their campaign", async () => {
  const value = await fixture();
  const first = (await value.agent.post("/api/campaigns").send(value.input).expect(201)).body.campaign;
  const second = (await value.agent.post("/api/campaigns").send({ ...value.input, name: "Second" }).expect(201)).body.campaign;
  await value.agent.post("/api/campaigns/" + first.id + "/prospects/import")
    .send({ csv, controlledAddressesConfirmed: true }).expect(200);
  const person = (await value.agent.get("/api/campaigns/" + first.id + "/prospects").expect(200)).body.prospects[0];
  const preview = await value.agent.get("/api/campaigns/" + first.id + "/preview")
    .query({ prospectId: person.id, stepNumber: 1 }).expect(200);
  assert.equal(preview.body.preview.subject, "Aisha, quick idea for Northwind");
  await value.agent.get("/api/campaigns/" + second.id + "/preview")
    .query({ prospectId: person.id, stepNumber: 1 }).expect(404);
});

test("invalid CSV format causes no writes and pagination inputs are bounded", async () => {
  const value = await fixture();
  const created = (await value.agent.post("/api/campaigns").send(value.input).expect(201)).body.campaign;
  await value.agent.post("/api/campaigns/" + created.id + "/prospects/import")
    .send({ csv: "email\nbad", controlledAddressesConfirmed: true }).expect(400);
  assert.equal(await value.campaigns.countProspects(created.id), 0);
  await value.agent.get("/api/campaigns/" + created.id + "/prospects").query({ limit: 500 }).expect(400);
});
