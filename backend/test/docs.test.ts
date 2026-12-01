import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import SwaggerParser from "@apidevtools/swagger-parser";
import type { OpenAPIV3 } from "openapi-types";
import request from "supertest";
import { createApp } from "../src/app.js";
import { openapi } from "../src/docs/openapi.js";
import { createFixture } from "./helpers.js";

test("the OpenAPI contract validates, has unique operations and matches its distributable JSON", async () => {
  await SwaggerParser.validate(structuredClone(openapi));
  const copy = JSON.parse(await readFile(new URL("../openapi/leadgpt.openapi.json", import.meta.url), "utf8"));
  assert.deepEqual(copy, openapi);
  const operations = Object.values(openapi.paths).flatMap(path => Object.entries(path!).filter(([method]) => ["get", "post", "patch"].includes(method)).map(([, value]) => value as OpenAPIV3.OperationObject));
  assert.equal(operations.length, 32);
  assert.equal(new Set(operations.map(value => value.operationId)).size, operations.length);
  const scheme = openapi.components!.securitySchemes!.OperatorSession!;
  assert.ok("type" in scheme); assert.equal(scheme.type, "apiKey");
});
test("every implemented business route is covered by the contract", async () => {
  const found = new Set<string>();
  async function scan(file: string, prefix: string, variable = "router", begin?: string, end?: string) {
    let source = await readFile(new URL("../src/" + file, import.meta.url), "utf8");
    if (begin) source = source.slice(source.indexOf(begin));
    if (end) source = source.slice(0, source.indexOf(end));
    const pattern = new RegExp(variable + '\\.(get|post|patch)\\("([^"\\n]+)"', "g");
    for (const match of source.matchAll(pattern)) {
      const path = (prefix + (match[2] === "/" ? "" : match[2])).replace(/:([A-Za-z]+)/g, "{$1}");
      found.add(match[1] + " " + path);
    }
  }
  await scan("auth.ts", "/api/auth");
  await scan("mailboxes/routes.ts", "/api/mailboxes"); await scan("mailboxes/routes.ts", "/api/mailboxes", "callback");
  await scan("campaigns/routes.ts", "/api/campaigns");
  await scan("sending/routes.ts", "/api/campaigns", "campaignsRouter"); await scan("sending/routes.ts", "/api/sending", "configRouter");
  await scan("replies/routes.ts", "/api/webhooks/nylas", "router", "export function createWebhookRoutes", "export function createInboxRoutes");
  await scan("replies/routes.ts", "/api", "router", "export function createInboxRoutes");
  found.add("get /api/health"); found.add("get /api/protected");
  const documented = new Set(Object.entries(openapi.paths).flatMap(([path, value]) => Object.keys(value!).filter(method => ["get", "post", "patch"].includes(method)).map(method => method + " " + path)));
  assert.deepEqual([...documented].sort(), [...found].sort());
});
test("documentation and all Swagger assets load with local CSP, without an operator session", async () => {
  const f = await createFixture();
  await request(f.app).get("/api/docs").expect(308).expect("Location", "/api/docs/");
  const page = await request(f.app).get("/api/docs/").expect(200);
  assert.match(page.text, /From first operator to first reply/);
  assert.match(page.headers["content-security-policy"], /script-src 'self'/);
  assert.doesNotMatch(page.headers["content-security-policy"], /upgrade-insecure-requests/);
  for (const path of ["/api/docs/theme.css", "/api/docs/init.js", "/api/docs/assets/swagger-ui.css", "/api/docs/assets/swagger-ui-bundle.js", "/api/docs/workflow", "/api/openapi.json"]) await request(f.app).get(path).expect(200);
  await request(f.app).get("/api/docs/assets/package.json").expect(404);
  await request(f.app).get("/api/docs/missing").expect(404);
  const init = await request(f.app).get("/api/docs/init.js");
  assert.match(init.text, /persistAuthorization: false/); assert.match(init.text, /validatorUrl: null/);
});
test("disabling documentation removes its pages and spec but preserves the API", async () => {
  const f = await createFixture(); const app = createApp({ ...f.config, docsEnabled: false }, f.sessions, async () => {});
  for (const path of ["/api/docs/", "/api-docs", "/api/openapi.json"]) await request(app).get(path).expect(404);
  await request(app).get("/api/health").expect(200);
  await request(app).get("/api/auth/me").expect(401);
});
