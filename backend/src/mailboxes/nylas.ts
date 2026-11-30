import { z } from "zod";
import type { NylasConfig } from "../config.js";
import type { GrantDetails, MailboxProvider } from "./types.js";

const grantSchema = z.object({
  id: z.string().min(1).max(200),
  email: z.string().trim().email().toLowerCase(),
  provider: z.string().min(1),
  grant_status: z.enum(["valid", "invalid"]),
  blocked: z.boolean().optional().default(false),
  scope: z.array(z.string()).optional().default([]),
});

export class NylasApiError extends Error {
  readonly status: number;
  readonly kind: string;
  readonly requestId: string | undefined;
  constructor(status: number, kind: string, requestId?: string) {
    super("Nylas request failed (" + status + ", " + kind + ")");
    this.name = "NylasApiError";
    this.status = status;
    this.kind = kind;
    this.requestId = requestId;
  }
}

export class NylasMailboxProvider implements MailboxProvider {
  constructor(private readonly config: NylasConfig, private readonly fetcher: typeof fetch = fetch) {}

  authorizationUrl(state: string, loginHint?: string) {
    const url = new URL("/v3/connect/auth", this.config.apiUri);
    url.searchParams.set("client_id", this.config.clientId);
    url.searchParams.set("redirect_uri", this.config.redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", state);
    if (loginHint) url.searchParams.set("login_hint", loginHint);
    return url.toString();
  }

  private async request(path: string, options: RequestInit = {}, authorize = true): Promise<unknown> {
    const headers = new Headers(options.headers);
    headers.set("Accept", "application/json");
    if (authorize) headers.set("Authorization", "Bearer " + this.config.apiKey);
    let response: Response;
    try {
      response = await this.fetcher(new URL(path, this.config.apiUri), {
        ...options, headers, redirect: "error", signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new NylasApiError(0, "network_or_timeout");
    }

    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const details = z.object({
        request_id: z.string().optional(),
        error: z.object({ type: z.string().optional() }).optional(),
      }).safeParse(body);
      throw new NylasApiError(
        response.status,
        details.success ? details.data.error?.type ?? "request_failed" : "request_failed",
        details.success ? details.data.request_id : undefined,
      );
    }
    return body;
  }

  async exchangeCode(code: string) {
    const body = await this.request("/v3/connect/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: this.config.clientId,
        client_secret: this.config.apiKey,
        grant_type: "authorization_code",
        code,
        redirect_uri: this.config.redirectUri,
      }),
    }, false);
    const parsed = z.object({ grant_id: z.string().min(1).max(200) }).safeParse(body);
    if (!parsed.success) throw new NylasApiError(502, "invalid_token_response");
    // Provider access/refresh tokens in the response are intentionally discarded.
    return parsed.data.grant_id;
  }

  async getGrant(id: string): Promise<GrantDetails> {
    const body = await this.request("/v3/grants/" + encodeURIComponent(id));
    const parsed = z.object({ data: grantSchema }).safeParse(body);
    if (!parsed.success || parsed.data.data.id !== id) {
      throw new NylasApiError(502, "invalid_grant_response");
    }
    const grant = parsed.data.data;
    return {
      id: grant.id, email: grant.email, provider: grant.provider,
      grantStatus: grant.grant_status, blocked: grant.blocked, scopes: grant.scope,
    };
  }

  async revokeGrant(id: string) {
    try {
      await this.request("/v3/grants/" + encodeURIComponent(id), { method: "DELETE" });
    } catch (error) {
      if (!(error instanceof NylasApiError && error.status === 404)) throw error;
    }
  }
}
