import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";

const keys = [
  "PORT", "MONGODB_URI", "FRONTEND_URL", "NODE_ENV", "OPERATOR_EMAIL",
  "OPERATOR_PASSWORD_HASH", "JWT_SECRET", "NYLAS_API_KEY", "NYLAS_CLIENT_ID",
  "NYLAS_API_URI", "NYLAS_REDIRECT_URI",
  "DRY_RUN", "WORKER_POLL_MS", "MAX_SEND_ATTEMPTS", "DAILY_SEND_LIMIT",
  "NYLAS_WEBHOOK_SECRET", "APP_URL", "MONGODB_HOST_OVERRIDE",
  "AUTH_MODE", "OPERATOR_REGISTRATION_TOKEN", "API_ORIGIN", "API_DOCS_ENABLED",
];

function withEnvironment(extra: Record<string, string>, run: () => void) {
  const original = new Map(keys.map(key => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    Object.assign(process.env, {
      MONGODB_URI: "mongodb://127.0.0.1:27017/test",
      OPERATOR_EMAIL: "operator@example.com",
      OPERATOR_PASSWORD_HASH: "$2b$12$" + "a".repeat(53),
      JWT_SECRET: "ab".repeat(32),
    }, extra);
    run();
  } finally {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test("authentication can run before Nylas is configured", () => {
  withEnvironment({}, () => assert.equal(loadConfig().nylas, null));
});

test("US Nylas configuration accepts localhost callback on a different port", () => {
  withEnvironment({ NYLAS_API_KEY: "fixture-key", NYLAS_CLIENT_ID: "fixture-client" }, () => {
    const result = loadConfig();
    assert.equal(result.nylas!.apiUri, "https://api.us.nylas.com");
    assert.equal(result.nylas!.redirectUri, "http://localhost:4000/api/mailboxes/nylas/callback");
  });
});

test("an arbitrary API host cannot receive the server's Nylas key", () => {
  withEnvironment({
    NYLAS_API_KEY: "fixture-key", NYLAS_CLIENT_ID: "fixture-client",
    NYLAS_API_URI: "https://other.example",
  }, () => assert.throws(() => loadConfig(), /NYLAS_API_URI/));
});

test("callback hostname must match frontend hostname for browser-bound OAuth", () => {
  withEnvironment({
    NYLAS_API_KEY: "fixture-key", NYLAS_CLIENT_ID: "fixture-client",
    NYLAS_REDIRECT_URI: "https://other.example/api/mailboxes/nylas/callback",
  }, () => assert.throws(() => loadConfig(), /same hostname/));
});

test("worker defaults to dry run, three attempts and twenty sends per UTC day", () => {
  withEnvironment({}, () => assert.deepEqual(loadConfig().worker, { dryRun: true, pollMs: 3000, maxAttempts: 3, dailyLimit: 20 }));
  withEnvironment({ DRY_RUN: "false" }, () => assert.equal(loadConfig().worker.dryRun, false));
});

test("worker flags and limits are validated instead of coercing arbitrary strings", () => {
  withEnvironment({ DRY_RUN: "no" }, () => assert.throws(() => loadConfig(), /DRY_RUN/));
  withEnvironment({ DAILY_SEND_LIMIT: "0" }, () => assert.throws(() => loadConfig(), /DAILY_SEND_LIMIT/));
});

test("reply configuration validates public origin and preserves local configuration defaults", () => {
  withEnvironment({}, () => assert.deepEqual(loadConfig().replies, { webhookSecret: null, publicApiUrl: null }));
  withEnvironment({ APP_URL: "https://fixture.trycloudflare.com", NYLAS_WEBHOOK_SECRET: "ab".repeat(32) }, () => assert.equal(loadConfig().replies.publicApiUrl, "https://fixture.trycloudflare.com"));
  withEnvironment({ APP_URL: "http://public.example" }, () => assert.throws(() => loadConfig(), /APP_URL/));
  withEnvironment({ NYLAS_WEBHOOK_SECRET: "short" }, () => assert.throws(() => loadConfig(), /NYLAS_WEBHOOK_SECRET/));
});
test("container host override preserves database name while leaving external hosts unchanged", () => {
  withEnvironment({ MONGODB_URI: "mongodb://127.0.0.1:27017/custom_db?retryWrites=false", MONGODB_HOST_OVERRIDE: "mongo" }, () => assert.equal(loadConfig().mongoUri, "mongodb://mongo:27017/custom_db?retryWrites=false"));
  withEnvironment({ MONGODB_URI: "mongodb+srv://cluster.example/database", MONGODB_HOST_OVERRIDE: "mongo" }, () => assert.equal(loadConfig().mongoUri, "mongodb+srv://cluster.example/database"));
});

test("fresh database mode permits API registration without legacy environment credentials", () => {
  withEnvironment({ AUTH_MODE: "database", OPERATOR_EMAIL: "", OPERATOR_PASSWORD_HASH: "", OPERATOR_REGISTRATION_TOKEN: "ab".repeat(32) }, () => {
    const config = loadConfig(); assert.equal(config.auth.operatorEmail, null); assert.equal(config.auth.authMode, "database"); assert.equal(config.auth.docsEnabled, true);
  });
  withEnvironment({ AUTH_MODE: "database" }, () => assert.throws(() => loadConfig(), /AUTH_MODE/));
  withEnvironment({ OPERATOR_REGISTRATION_TOKEN: "short" }, () => assert.throws(() => loadConfig(), /OPERATOR_REGISTRATION_TOKEN/));
});
test("documentation defaults off in production and trusts only a configured API origin", () => {
  withEnvironment({}, () => assert.equal(loadConfig().auth.apiOrigin, "http://localhost:4000"));
  withEnvironment({ NODE_ENV: "production" }, () => assert.equal(loadConfig().auth.docsEnabled, false));
  withEnvironment({ NODE_ENV: "production", API_DOCS_ENABLED: "true", API_ORIGIN: "https://api.example.com" }, () => assert.equal(loadConfig().auth.apiOrigin, "https://api.example.com"));
  withEnvironment({ API_ORIGIN: "http://localhost:4000/wrong-path" }, () => assert.throws(() => loadConfig(), /API_ORIGIN/));
  withEnvironment({ NODE_ENV: "production", API_ORIGIN: "http://api.example.com" }, () => assert.throws(() => loadConfig(), /API_ORIGIN/));
});
