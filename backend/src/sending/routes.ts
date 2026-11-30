import { Router } from "express";
import { z } from "zod";
import { renderStep } from "../campaigns/templates.js";
import { campaignIdentifier } from "../campaigns/validation.js";
import { publicCampaign, type CampaignServices } from "../campaigns/types.js";
import type { SendingServices } from "./types.js";
import { publicMailbox } from "../mailboxes/types.js";

export function createSendingRoutes(campaigns: CampaignServices, services: SendingServices) {
  const campaignsRouter = Router();
  const configRouter = Router();
  configRouter.get("/config", async (_req, res) => {
    const [workers, mailboxes] = await Promise.all([services.store.workers(new Date()), campaigns.mailboxes.list()]);
    res.json({
      liveEnabled: !services.config.dryRun && services.providerConfigured && !!services.repliesReady,
      repliesReady: !!services.repliesReady,
      dailyLimit: services.config.dailyLimit, maxAttempts: services.config.maxAttempts,
      pollMs: services.config.pollMs, workers,
      connectedMailboxes: mailboxes.filter(mailbox => mailbox.status === "connected").map(publicMailbox),
    });
  });
  campaignsRouter.get("/:id/sending", async (req, res) => {
    const id = campaignIdentifier.safeParse(req.params.id);
    if (!id.success) { res.status(400).json({ error: "Invalid campaign ID" }); return; }
    const campaign = await campaigns.store.find(id.data);
    if (!campaign) { res.status(404).json({ error: "Campaign not found" }); return; }
    const [total, report, mailbox] = await Promise.all([
      campaigns.store.countProspects(campaign.id), services.store.report(campaign.id, services.config.dailyLimit, new Date()),
      campaigns.mailboxes.find(campaign.mailboxId),
    ]);
    res.json({ campaign: publicCampaign(campaign, total), report, mailbox: mailbox ? publicMailbox(mailbox) : null });
  });
  campaignsRouter.post("/:id/mailbox", async (req, res) => {
    const id = campaignIdentifier.safeParse(req.params.id);
    const input = z.object({ mailboxId: campaignIdentifier, revision: z.string().min(1).max(200) }).safeParse(req.body);
    if (!id.success || !input.success) { res.status(400).json({ error: "Choose a connected mailbox and use the saved draft revision" }); return; }
    const campaign = await campaigns.store.find(id.data);
    if (!campaign) { res.status(404).json({ error: "Campaign not found" }); return; }
    if (campaign.status !== "draft") { res.status(409).json({ error: "The sending mailbox can be changed only while the campaign is a draft" }); return; }
    const mailbox = await campaigns.mailboxes.find(input.data.mailboxId);
    if (!mailbox || mailbox.status !== "connected") { res.status(409).json({ error: "Select a mailbox that currently shows Connected" }); return; }
    const updated = await campaigns.store.updateDraft(campaign.id, input.data.revision, {
      name: campaign.name, mailboxId: mailbox.id, steps: campaign.steps,
    });
    if (!updated) { res.status(409).json({ error: "This draft changed. Open the campaign again before selecting its mailbox." }); return; }
    res.json({ campaign: publicCampaign(updated, await campaigns.store.countProspects(updated.id)), mailbox: publicMailbox(mailbox) });
  });
  campaignsRouter.post("/:id/activate", async (req, res) => {
    const id = campaignIdentifier.safeParse(req.params.id);
    const input = z.object({ revision: z.string().min(1), mode: z.enum(["dry_run", "live"]), controlledAddressesConfirmed: z.literal(true) }).safeParse(req.body);
    if (!id.success || !input.success) { res.status(400).json({ error: "Choose a sending mode, use the saved draft revision and confirm you control the recipients" }); return; }
    if (input.data.mode === "live" && (services.config.dryRun || !services.providerConfigured)) {
      res.status(409).json({ error: "Live sending is disabled on this server. Use a dry run first." }); return;
    }
    if (input.data.mode === "live" && !services.repliesReady) {
      res.status(409).json({ error: "Configure signed reply webhooks before activating live sending" }); return;
    }
    const campaign = await campaigns.store.find(id.data);
    if (!campaign) { res.status(404).json({ error: "Campaign not found" }); return; }
    if (campaign.status === "draft" && campaign.revision !== input.data.revision) {
      res.status(409).json({ error: "This draft changed in another session. Open it again before activation." }); return;
    }
    const mailbox = await campaigns.mailboxes.find(campaign.mailboxId);
    if (!mailbox || mailbox.status !== "connected") {
      res.status(409).json({ error: "The mailbox saved on this campaign is unavailable. In Sending, select your connected account and click Use this mailbox." }); return;
    }
    const total = await campaigns.store.countProspects(campaign.id);
    if (total < 5) { res.status(409).json({ error: "Import at least five unique email addresses you control before activation" }); return; }
    if (campaign.steps.some(step => /\[Your Name\]/i.test(step.body))) {
      res.status(400).json({ error: "Replace [Your Name] in every email body and save the draft before activation" }); return;
    }
    // Validate each recipient's rendered sequence while still a draft. The worker
    // repeats this check for any rows from an import already in flight.
    for (let page = 1; (page - 1) * 100 < total; page++) {
      const audience = await campaigns.store.listProspects(campaign.id, page, 100);
      try { for (const prospect of audience.prospects) for (const step of campaign.steps) renderStep(step, prospect); }
      catch { res.status(400).json({ error: "A personalized email is invalid or too long. Review the sequence and CSV fields." }); return; }
    }
    const result = await services.store.activate(campaign.id, input.data.revision, input.data.mode, mailbox, new Date());
    if (!result) { res.status(409).json({ error: "The campaign changed or was already activated in a different mode. Open it again." }); return; }
    res.json({ campaign: publicCampaign(result, await campaigns.store.countProspects(result.id)) });
  });
  campaignsRouter.post("/:id/stop", async (req, res) => {
    const id = campaignIdentifier.safeParse(req.params.id);
    if (!id.success) { res.status(400).json({ error: "Invalid campaign ID" }); return; }
    const campaign = await services.store.stop(id.data, new Date());
    if (!campaign) { res.status(404).json({ error: "Campaign not found" }); return; }
    if (campaign.status === "draft") { res.status(409).json({ error: "The draft has not been activated" }); return; }
    res.json({ campaign: publicCampaign(campaign, await campaigns.store.countProspects(campaign.id)) });
  });
  return { configRouter, campaignsRouter };
}
