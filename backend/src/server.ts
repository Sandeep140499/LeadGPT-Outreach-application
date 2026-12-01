import "dotenv/config";
import mongoose from "mongoose";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { AuthSession, mongoSessions } from "./session-store.js";
import { Mailbox, OAuthState, mongoMailboxes, mongoOAuthStates } from "./mailboxes/store.js";
import { NylasMailboxProvider } from "./mailboxes/nylas.js";
import { Campaign, Prospect, mongoCampaigns } from "./campaigns/store.js";
import { MailboxLease, MailboxQuota, SendJob, WorkerHeartbeat, mongoSending } from "./sending/store.js";
import { InboundEvent } from "./replies/model.js";
import { mongoReplies } from "./replies/store.js";
import { ReplyProcessor } from "./replies/service.js";
import { NylasReplyReader } from "./replies/nylas.js";
import { Operator, mongoOperators } from "./operator-store.js";

async function start() {
  const config = loadConfig();
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 10000 });
  await Promise.all([AuthSession.init(), Operator.init(), Mailbox.init(), OAuthState.init(), Campaign.init(), Prospect.init(), SendJob.init(), MailboxQuota.init(), MailboxLease.init(), WorkerHeartbeat.init(), InboundEvent.init()]);
  console.log("MongoDB connected");
  console.log("Nylas mailbox integration: " + (config.nylas ? new URL(config.nylas.apiUri).hostname : "not configured"));
  console.log("Campaign drafts and CSV import ready");
  console.log("Sending integration ready: " + (config.worker.dryRun ? "DRY_RUN=true" : "live activation enabled"));
  console.log("Signed reply webhooks: " + (config.replies.webhookSecret ? "configured" : "awaiting setup"));
  const replies = new ReplyProcessor(mongoReplies, config.nylas ? new NylasReplyReader(config.nylas) : null);

  const app = createApp(config.auth, mongoSessions, async () => {
    const database = mongoose.connection.db;
    if (!database) throw new Error("Database connection is unavailable");
    await database.admin().ping();
  }, {
    provider: config.nylas ? new NylasMailboxProvider(config.nylas) : null,
    states: mongoOAuthStates,
    mailboxes: mongoMailboxes,
  }, { store: mongoCampaigns, mailboxes: mongoMailboxes }, { store: mongoSending, config: config.worker, providerConfigured: config.nylas !== null, repliesReady: !!config.replies.webhookSecret }, {
    secret: config.replies.webhookSecret, publicApiUrl: config.replies.publicApiUrl,
    accept: notification => replies.accept(notification), queries: mongoReplies,
  }, mongoOperators);

  const server = app.listen(config.port, () => {
    console.log("API running at http://localhost:" + config.port);
    if (config.auth.docsEnabled) console.log("Swagger UI: http://localhost:" + config.port + "/api/docs/");
  });
  server.on("error", (error) => {
    console.error("API server error:", error.message);
    process.exit(1);
  });

  mongoose.connection.on("error", (error: Error) => {
    console.error("Database error:", error.message);
  });

  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      if (stopping) return;
      stopping = true;
      const timeout = setTimeout(() => process.exit(1), 10000);
      timeout.unref();
      server.close(() => {
        void mongoose.disconnect().then(() => {
          clearTimeout(timeout);
        }).catch(() => process.exit(1));
      });
    });
  }
}

start().catch((error: unknown) => {
  console.error("Startup failed:", error instanceof Error ? error.message : "Unknown error");
  process.exit(1);
});
