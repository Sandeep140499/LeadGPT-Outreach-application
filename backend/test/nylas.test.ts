import assert from "node:assert/strict";
import { test } from "node:test";
import { NylasApiError, NylasMailboxProvider } from "../src/mailboxes/nylas.js";
import type { NylasConfig } from "../src/config.js";

const config: NylasConfig = {
  apiKey: "fixture-api-key-not-a-real-secret",
  clientId: "fixture-client", apiUri: "https://api.us.nylas.com",
  redirectUri: "http://localhost:4000/api/mailboxes/nylas/callback",
};

test("authorization URL uses US region and never includes the API key", () => {
  const provider = new NylasMailboxProvider(config);
  const url = new URL(provider.authorizationUrl("random-state", "sender@example.com"));
  assert.equal(url.origin, config.apiUri);
  assert.equal(url.pathname, "/v3/connect/auth");
  assert.equal(url.searchParams.get("client_id"), config.clientId);
  assert.equal(url.searchParams.get("redirect_uri"), config.redirectUri);
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("state"), "random-state");
  assert.equal(url.searchParams.get("login_hint"), "sender@example.com");
  assert.ok(!url.toString().includes(config.apiKey));
});

test("token exchange uses API key as client_secret and discards returned tokens", async () => {
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), config.apiUri + "/v3/connect/token");
    assert.equal(init?.method, "POST");
    assert.equal(new Headers(init?.headers).get("Authorization"), null);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.client_secret, config.apiKey);
    assert.equal(body.client_id, config.clientId);
    assert.equal(body.redirect_uri, config.redirectUri);
    assert.equal(body.grant_type, "authorization_code");
    return Response.json({ grant_id: "grant-001", access_token: "discard-me", refresh_token: "discard-too" });
  };
  assert.equal(await new NylasMailboxProvider(config, fetcher).exchangeCode("one-use-code"), "grant-001");
});

test("grant lookup validates the response and uses server-side authorization", async () => {
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), config.apiUri + "/v3/grants/grant-001");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer " + config.apiKey);
    assert.equal(init?.redirect, "error");
    return Response.json({ data: {
      id: "grant-001", email: "Sender@example.com", provider: "google", grant_status: "valid",
    } });
  };
  const result = await new NylasMailboxProvider(config, fetcher).getGrant("grant-001");
  assert.equal(result.email, "sender@example.com");
  assert.equal(result.grantStatus, "valid");
});

test("a deleted grant is already disconnected; retrying its deletion succeeds", async () => {
  const fetcher: typeof fetch = async () => Response.json({ error: { type: "not_found" } }, { status: 404 });
  await new NylasMailboxProvider(config, fetcher).revokeGrant("grant-001");
});

test("provider errors expose safe metadata without raw response contents", async () => {
  const fetcher: typeof fetch = async () => Response.json({
    request_id: "request-001",
    error: { type: "api.invalid_api_key", message: "sensitive-provider-message" },
  }, { status: 401 });
  await assert.rejects(
    new NylasMailboxProvider(config, fetcher).getGrant("grant-001"),
    (error: unknown) => error instanceof NylasApiError && error.status === 401 &&
      !error.message.includes("sensitive-provider-message") && !error.message.includes(config.apiKey),
  );
});
