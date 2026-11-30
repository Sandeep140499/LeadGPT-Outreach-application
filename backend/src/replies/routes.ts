import { createHmac, timingSafeEqual } from "node:crypto";
import { gunzipSync } from "node:zlib";
import getRawBody from "raw-body";
import { Router } from "express";
import { z } from "zod";
import { parseNotification } from "./message.js";
import type { ReplyServices } from "./types.js";

export const WEBHOOK_PATH = "/api/webhooks/nylas";
export function createWebhookRoutes(services: ReplyServices) {
  const router = Router();
  router.get("/", (req, res) => {
    const challenge = req.query.challenge;
    if (typeof challenge !== "string" || !challenge || challenge.length > 4096) { res.status(400).json({ error: "A single challenge value is required" }); return; }
    res.setHeader("Cache-Control", "no-store");
    res.status(200).type("text/plain").send(challenge);
  });
  router.post("/", async (req, res) => {
    if (!services.secret) { res.status(503).json({ error: "Webhook verification is not configured" }); return; }
    let raw: Buffer;
    try { raw = await getRawBody(req, { length: req.headers["content-length"], limit: "2mb" }); }
    catch (error) {
      const status = error && typeof error === "object" && "statusCode" in error && error.statusCode === 413 ? 413 : 400;
      res.status(status).json({ error: "Webhook body is invalid or too large" }); return;
    }
    const signature = req.get("x-nylas-signature") ?? "";
    if (!/^[a-f0-9]{64}$/i.test(signature) || !timingSafeEqual(createHmac("sha256", services.secret).update(raw).digest(), Buffer.from(signature, "hex"))) {
      res.status(401).json({ error: "Invalid webhook signature" }); return;
    }
    let notification;
    try {
      const encoding = (req.get("content-encoding") ?? "identity").toLowerCase();
      if (!["identity", "gzip"].includes(encoding)) { res.status(415).json({ error: "Unsupported webhook content encoding" }); return; }
      const bytes = encoding === "gzip" ? gunzipSync(raw, { maxOutputLength: 2 * 1024 * 1024 }) : raw;
      notification = parseNotification(JSON.parse(bytes.toString("utf8")));
    } catch { res.status(400).json({ error: "Invalid webhook notification" }); return; }
    if (!notification) { res.status(200).json({ status: "ignored" }); return; }
    try {
      const result = await services.accept(notification);
      res.status(202).json({ status: "accepted", ...result });
    } catch {
      // Nylas retries 503; never acknowledge a notification that failed to persist.
      res.status(503).json({ error: "Webhook could not be stored; retry delivery" });
    }
  });
  return router;
}

export function createInboxRoutes(services: ReplyServices) {
  const router = Router();
  router.get("/dashboard", async (_req, res) => res.json({ totals: await services.queries.dashboard() }));
  router.get("/inbox", async (req, res) => {
    const paging = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) }).safeParse(req.query);
    if (!paging.success) { res.status(400).json({ error: "Invalid inbox page settings" }); return; }
    res.json({ ...await services.queries.inbox(paging.data.page, paging.data.limit), ...paging.data });
  });
  router.get("/inbox/status", async (_req, res) => {
    res.json({ configured: !!services.secret, endpoint: services.publicApiUrl ? new URL(WEBHOOK_PATH, services.publicApiUrl).toString() : null, ...await services.queries.status() });
  });
  router.post("/inbox/events/:id/retry", async (req, res) => {
    if (!/^[a-f0-9]{64}$/i.test(req.params.id)) { res.status(400).json({ error: "Invalid notification ID" }); return; }
    if (!await services.queries.retryEvent(req.params.id, new Date())) { res.status(409).json({ error: "This notification is no longer waiting for a retry" }); return; }
    res.status(204).end();
  });
  router.post("/inbox/events/:id/dismiss", async (req, res) => {
    if (!/^[a-f0-9]{64}$/i.test(req.params.id) || req.body?.confirmUnrelated !== true) { res.status(400).json({ error: "Confirm that this notification is unrelated before dismissing it" }); return; }
    if (!await services.queries.dismissEvent(req.params.id, new Date())) { res.status(409).json({ error: "Only an unmatched notification awaiting review can be dismissed" }); return; }
    res.status(204).end();
  });
  return router;
}
