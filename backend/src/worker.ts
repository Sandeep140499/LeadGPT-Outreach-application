import "dotenv/config";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import mongoose from "mongoose";
import { loadConfig } from "./config.js";
import { Campaign, Prospect } from "./campaigns/store.js";
import { Mailbox } from "./mailboxes/store.js";
import { SendingEngine } from "./sending/engine.js";
import { NylasSender } from "./sending/nylas.js";
import { MailboxLease, MailboxQuota, SendJob, WorkerHeartbeat, mongoSending } from "./sending/store.js";
import { InboundEvent } from "./replies/model.js";
import { mongoReplies } from "./replies/store.js";
import { ReplyProcessor } from "./replies/service.js";
import { NylasReplyReader } from "./replies/nylas.js";

async function start() {
  const config = loadConfig();
  if (!config.worker.dryRun && !config.nylas) throw new Error("Configure Nylas before enabling live sending");
  if (!config.worker.dryRun && !config.replies.webhookSecret) throw new Error("Configure the signed reply webhook before starting a live worker");
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 10000 });
  await Promise.all([Campaign.init(), Prospect.init(), Mailbox.init(), SendJob.init(), MailboxQuota.init(), MailboxLease.init(), WorkerHeartbeat.init(), InboundEvent.init()]);
  const engine = new SendingEngine(mongoSending, config.nylas ? new NylasSender(config.nylas) : null, config.worker);
  const replies = new ReplyProcessor(mongoReplies, config.nylas ? new NylasReplyReader(config.nylas) : null);
  const instance = randomUUID();
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());
  await mongoSending.heartbeat(instance, config.worker.dryRun, new Date());
  const heartbeat = setInterval(() => {
    void mongoSending.heartbeat(instance, config.worker.dryRun, new Date()).catch(() => console.error("Worker heartbeat could not be saved"));
  }, 10000);
  heartbeat.unref();
  console.log("Worker connected to MongoDB");
  console.log("Worker mode: " + (config.worker.dryRun ? "DRY RUN — sends are simulated" : "LIVE — real email may be sent"));
  console.log("Daily mailbox limit: " + config.worker.dailyLimit + "; day resets at 00:00 UTC");
  try {
    while (!stop.signal.aborted) {
      try {
        // Bounded batches let one process drain a small sequence promptly while
        // every job still uses the same atomic claim as concurrent workers.
        for (let processed = 0; processed < 10 && !stop.signal.aborted; processed++) {
          for (let incoming = 0; incoming < 5 && !stop.signal.aborted; incoming++) {
            if (!await replies.tick()) break;
          }
          if (stop.signal.aborted) break;
          if (!await engine.tick()) break;
        }
      } catch (error) {
        console.error("Worker iteration failed:", error instanceof Error ? error.message : "Unknown error");
      }
      try { await delay(config.worker.pollMs, undefined, { signal: stop.signal }); }
      catch { if (!stop.signal.aborted) throw new Error("Worker poll interrupted"); }
    }
  } finally {
    clearInterval(heartbeat);
    await WorkerHeartbeat.deleteOne({ _id: instance });
    await mongoose.disconnect();
  }
}

start().catch((error: unknown) => {
  console.error("Worker startup failed:", error instanceof Error ? error.message : "Unknown error");
  process.exit(1);
});
