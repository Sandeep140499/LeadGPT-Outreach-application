import { createHash, randomBytes } from "node:crypto";
import { Router, type CookieOptions, type RequestHandler } from "express";
import { z } from "zod";
import type { AuthConfig } from "../config.js";
import { NylasApiError } from "./nylas.js";
import { publicMailbox, type MailboxServices } from "./types.js";

export const OAUTH_COOKIE = "leadgpt_mailbox_oauth";
export const CALLBACK_PATH = "/api/mailboxes/nylas/callback";
const OAUTH_SECONDS = 10 * 60;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const identifier = z.string().regex(/^[a-f0-9]{24}$/i);
const allowedProviders = new Set(["google", "microsoft", "imap", "ews", "icloud", "yahoo"]);

function logFailure(operation: string, error: unknown) {
  if (error instanceof NylasApiError) {
    console.error("Nylas operation failed:", operation, {
      status: error.status, kind: error.kind, requestId: error.requestId,
    });
  } else {
    // Never log OAuth URLs, codes, request bodies, tokens or raw provider responses.
    console.error("Mailbox operation failed:", operation);
  }
}

export function createMailboxRoutes(config: AuthConfig, services: MailboxServices, requireAuth: RequestHandler) {
  const router = Router();
  const callback = Router();
  const cookie: CookieOptions = {
    httpOnly: true, secure: config.secureCookies, sameSite: "lax", path: CALLBACK_PATH,
  };
  const goBack = (status: string) => {
    const url = new URL("/", config.frontendOrigin);
    url.searchParams.set("mailbox", status);
    return url.toString();
  };

  router.get("/", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      configured: services.provider !== null,
      mailboxes: (await services.mailboxes.list()).map(publicMailbox),
    });
  });

  router.post("/nylas/connect", async (req, res) => {
    if (!services.provider) {
      res.status(503).json({ error: "Mailbox connection is not configured on the server" });
      return;
    }
    const parsed = z.object({ mailboxId: identifier.optional() }).safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid mailbox selection" });
      return;
    }
    let loginHint: string | undefined;
    if (parsed.data.mailboxId) {
      const mailbox = await services.mailboxes.find(parsed.data.mailboxId);
      if (!mailbox) { res.status(404).json({ error: "Mailbox not found" }); return; }
      if (mailbox.status === "disconnecting") {
        res.status(409).json({ error: "Finish disconnecting this mailbox before reconnecting it" });
        return;
      }
      loginHint = mailbox.email;
    }

    const state = randomBytes(32).toString("base64url");
    const binding = randomBytes(32).toString("base64url");
    await services.states.create({
      stateHash: hash(state), bindingHash: hash(binding),
      sessionId: res.locals.sessionId as string,
      expiresAt: new Date(Date.now() + OAUTH_SECONDS * 1000),
    });
    res.setHeader("Cache-Control", "no-store");
    res.cookie(OAUTH_COOKIE, binding, { ...cookie, maxAge: OAUTH_SECONDS * 1000 });
    res.json({ authorizationUrl: services.provider.authorizationUrl(state, loginHint) });
  });

  // A top-level OAuth callback has its own session guard and one-use state validation.
  callback.get("/nylas/callback", requireAuth, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const binding: unknown = req.cookies?.[OAUTH_COOKIE];
    if (!/^[A-Za-z0-9_-]{43}$/.test(state) || typeof binding !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(binding)) {
      res.redirect(303, goBack("invalid_state"));
      return;
    }
    const accepted = await services.states.consume(
      hash(state), hash(binding), res.locals.sessionId as string, new Date(),
    );
    if (!accepted) {
      res.redirect(303, goBack("invalid_state"));
      return;
    }
    res.clearCookie(OAUTH_COOKIE, cookie);
    if (req.query.error) { res.redirect(303, goBack("cancelled")); return; }
    const code = typeof req.query.code === "string" ? req.query.code : "";
    if (!code || code.length > 4096 || !services.provider) {
      res.redirect(303, goBack("failed"));
      return;
    }
    try {
      const grantId = await services.provider.exchangeCode(code);
      const grant = await services.provider.getGrant(grantId);
      if (grant.grantStatus !== "valid" || grant.blocked || !allowedProviders.has(grant.provider)) {
        res.redirect(303, goBack("failed"));
        return;
      }
      await services.mailboxes.saveConnected(grant);
      res.redirect(303, goBack("connected"));
    } catch (error) {
      logFailure("connect", error);
      res.redirect(303, goBack("failed"));
    }
  });

  router.post("/:id/refresh", async (req, res) => {
    const id = identifier.safeParse(req.params.id);
    if (!id.success) { res.status(400).json({ error: "Invalid mailbox ID" }); return; }
    const current = await services.mailboxes.find(id.data);
    if (!current) { res.status(404).json({ error: "Mailbox not found" }); return; }
    if (!services.provider) { res.status(503).json({ error: "Mailbox connection is not configured" }); return; }
    if (current.status === "disconnecting" || current.status === "disconnected") {
      res.status(409).json({ error: "This mailbox is disconnected or disconnecting" });
      return;
    }
    try {
      let status: "connected" | "needs_reauth";
      try {
        const grant = await services.provider.getGrant(current.grantId);
        status = grant.grantStatus === "valid" && !grant.blocked ? "connected" : "needs_reauth";
      } catch (error) {
        if (error instanceof NylasApiError && error.status === 404) status = "needs_reauth";
        else throw error;
      }
      const updated = await services.mailboxes.setStatus(current.id, current.revision, status);
      const result = updated ?? await services.mailboxes.find(current.id);
      if (!result) { res.status(404).json({ error: "Mailbox not found" }); return; }
      res.json({ mailbox: publicMailbox(result) });
    } catch (error) {
      logFailure("refresh", error);
      res.status(502).json({ error: "Mailbox status could not be checked. Please try again." });
    }
  });

  router.post("/:id/disconnect", async (req, res) => {
    const id = identifier.safeParse(req.params.id);
    if (!id.success) { res.status(400).json({ error: "Invalid mailbox ID" }); return; }
    const current = await services.mailboxes.find(id.data);
    if (!current) { res.status(404).json({ error: "Mailbox not found" }); return; }
    if (current.status === "disconnected") { res.json({ mailbox: publicMailbox(current) }); return; }
    if (!services.provider) { res.status(503).json({ error: "Mailbox connection is not configured" }); return; }

    // Persist the blocked state before revocation. A timeout must never resume sends.
    const claimed = await services.mailboxes.setStatus(current.id, current.revision, "disconnecting");
    if (!claimed) {
      res.status(409).json({ error: "The mailbox changed. Refresh and try again." });
      return;
    }
    try {
      await services.provider.revokeGrant(claimed.grantId);
      const updated = await services.mailboxes.setStatus(claimed.id, claimed.revision, "disconnected");
      const result = updated ?? await services.mailboxes.find(claimed.id);
      if (!result) { res.status(404).json({ error: "Mailbox not found" }); return; }
      res.json({ mailbox: publicMailbox(result) });
    } catch (error) {
      logFailure("disconnect", error);
      res.status(502).json({ error: "Disconnect is pending. Please retry to finish disconnecting." });
    }
  });

  return { router, callback };
}
