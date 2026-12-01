import express, { Router, type ErrorRequestHandler } from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import { createAuth, trustedOrigin, type SessionStore } from "./auth.js";
import type { AuthConfig } from "./config.js";
import { createMailboxRoutes } from "./mailboxes/routes.js";
import type { MailboxServices } from "./mailboxes/types.js";
import { createCampaignRoutes } from "./campaigns/routes.js";
import type { CampaignServices } from "./campaigns/types.js";
import { createSendingRoutes } from "./sending/routes.js";
import type { SendingServices } from "./sending/types.js";
import { createInboxRoutes, createWebhookRoutes, WEBHOOK_PATH } from "./replies/routes.js";
import type { ReplyServices } from "./replies/types.js";
import type { OperatorStore } from "./operator-store.js";
import { mountDocumentation } from "./docs/routes.js";

export function createApp(
  config: AuthConfig,
  sessions: SessionStore,
  checkDatabase: () => Promise<void>,
  mailboxServices?: MailboxServices,
  campaignServices?: CampaignServices,
  sendingServices?: SendingServices,
  replyServices?: ReplyServices,
  operators?: OperatorStore,
) {
  const app = express();
  app.use(helmet());
  const allowedOrigins = [config.frontendOrigin];
  if (config.docsEnabled !== false && config.apiOrigin) allowedOrigins.push(config.apiOrigin);
  app.use(cors({ origin: allowedOrigins, credentials: true }));
  mountDocumentation(app, config.docsEnabled !== false);
  // Preserve raw (including gzip) bytes for HMAC verification. This public
  // endpoint has its own authentication and must precede JSON/browser guards.
  if (replyServices) app.use(WEBHOOK_PATH, createWebhookRoutes(replyServices));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use("/api", trustedOrigin(allowedOrigins));

  app.get("/api/health", async (_req, res) => {
    try {
      await checkDatabase();
      res.json({ status: "ok", database: "connected" });
    } catch {
      res.status(503).json({ status: "error", database: "unavailable" });
    }
  });

  const auth = createAuth(config, sessions, operators);
  app.use("/api/auth", auth.router);
  const mailboxes = mailboxServices ? createMailboxRoutes(config, mailboxServices, auth.requireAuth) : null;
  if (mailboxes) app.use("/api/mailboxes", mailboxes.callback);

  // Add future campaign, mailbox, prospect and dashboard routes to protectedApi.
  // Nylas public callbacks/webhooks will be mounted separately with their own validation.
  const protectedApi = Router();
  protectedApi.use(auth.requireAuth);
  if (replyServices) protectedApi.use(createInboxRoutes(replyServices));
  if (mailboxes) protectedApi.use("/mailboxes", mailboxes.router);
  if (campaignServices) protectedApi.use("/campaigns", createCampaignRoutes(campaignServices));
  if (campaignServices && sendingServices) {
    const sending = createSendingRoutes(campaignServices, sendingServices);
    protectedApi.use("/campaigns", sending.campaignsRouter);
    protectedApi.use("/sending", sending.configRouter);
  }
  protectedApi.get("/protected", (_req, res) => {
    res.json({
      message: "Authenticated request succeeded",
      user: res.locals.operator,
    });
  });
  app.use("/api", protectedApi);

  app.use((_req, res) => {
    res.status(404).json({ error: "Route not found" });
  });

  const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    if (error && typeof error === "object" && "type" in error) {
      if (error.type === "entity.parse.failed") {
        res.status(400).json({ error: "Invalid JSON body" });
        return;
      }
      if (error.type === "entity.too.large") {
        res.status(413).json({ error: "Request body is too large" });
        return;
      }
    }
    console.error("API request failed:", error instanceof Error ? error.message : "Unknown error");
    res.status(500).json({ error: "Internal server error" });
  };
  app.use(errorHandler);
  return app;
}
