import { Router } from "express";
import { z } from "zod";
import { CsvInputError, importReport, parseProspectsCsv } from "./csv.js";
import { DEFAULT_STEPS } from "./default-steps.js";
import { renderStep } from "./templates.js";
import { CampaignDraftError, publicCampaign, publicCampaignSummary, type CampaignServices } from "./types.js";
import { campaignIdentifier, campaignInputSchema } from "./validation.js";

export function createCampaignRoutes(services: CampaignServices) {
  const router = Router();
  router.get("/templates", (_req, res) => {
    res.json({ steps: DEFAULT_STEPS, variables: ["firstName", "lastName", "email", "company", "title"] });
  });
  router.get("/", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ campaigns: (await services.store.list()).map(publicCampaignSummary) });
  });
  router.post("/", async (req, res) => {
    const input = campaignInputSchema.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ error: input.error.issues.map(issue => issue.path.join(".") + ": " + issue.message).join("; ") });
      return;
    }
    const mailbox = await services.mailboxes.find(input.data.mailboxId);
    if (!mailbox || mailbox.status !== "connected") {
      res.status(409).json({ error: "Select a connected mailbox" });
      return;
    }
    const campaign = await services.store.create(input.data);
    res.status(201).json({ campaign: publicCampaign(campaign, 0) });
  });
  router.get("/:id", async (req, res) => {
    const id = campaignIdentifier.safeParse(req.params.id);
    if (!id.success) { res.status(400).json({ error: "Invalid campaign ID" }); return; }
    const campaign = await services.store.find(id.data);
    if (!campaign) { res.status(404).json({ error: "Campaign not found" }); return; }
    res.json({ campaign: publicCampaign(campaign, await services.store.countProspects(campaign.id)) });
  });
  router.patch("/:id", async (req, res) => {
    const id = campaignIdentifier.safeParse(req.params.id);
    const input = campaignInputSchema.safeParse(req.body);
    const revision = z.string().min(1).safeParse(req.body?.revision);
    if (!id.success || !input.success || !revision.success) {
      res.status(400).json({ error: !input.success
        ? input.error.issues.map(issue => issue.path.join(".") + ": " + issue.message).join("; ")
        : "A valid campaign ID and revision are required" });
      return;
    }
    const mailbox = await services.mailboxes.find(input.data.mailboxId);
    if (!mailbox || mailbox.status !== "connected") {
      res.status(409).json({ error: "Select a connected mailbox" }); return;
    }
    const result = await services.store.updateDraft(id.data, revision.data, input.data);
    if (!result) {
      res.status(409).json({ error: "This draft changed or is no longer editable. Reload it and try again." });
      return;
    }
    res.json({ campaign: publicCampaign(result, await services.store.countProspects(result.id)) });
  });
  router.get("/:id/prospects", async (req, res) => {
    const id = campaignIdentifier.safeParse(req.params.id);
    const paging = z.object({
      page: z.coerce.number().int().min(1).max(10000).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }).safeParse(req.query);
    if (!id.success || !paging.success) { res.status(400).json({ error: "Invalid campaign ID or page settings" }); return; }
    if (!await services.store.find(id.data)) { res.status(404).json({ error: "Campaign not found" }); return; }
    res.json({ ...await services.store.listProspects(id.data, paging.data.page, paging.data.limit), ...paging.data });
  });
  router.post("/:id/prospects/import", async (req, res) => {
    const id = campaignIdentifier.safeParse(req.params.id);
    const input = z.object({ csv: z.string(), controlledAddressesConfirmed: z.literal(true) }).safeParse(req.body);
    if (!id.success || !input.success) {
      res.status(400).json({ error: "Choose a CSV and confirm you control all recipient email addresses" }); return;
    }
    const campaign = await services.store.find(id.data);
    if (!campaign) { res.status(404).json({ error: "Campaign not found" }); return; }
    if (campaign.status !== "draft") { res.status(409).json({ error: "Import recipients while the campaign is a draft" }); return; }
    try {
      const parsed = parseProspectsCsv(input.data.csv);
      const inserted = await services.store.importProspects(campaign.id, parsed.candidates.map(row => row.fields));
      res.json({ report: importReport(parsed, inserted), prospectCount: await services.store.countProspects(campaign.id) });
    } catch (error) {
      if (error instanceof CampaignDraftError) { res.status(409).json({ error: error.message }); return; }
      if (!(error instanceof CsvInputError)) throw error;
      res.status(error.status).json({ error: error.message });
    }
  });
  router.get("/:id/preview", async (req, res) => {
    const id = campaignIdentifier.safeParse(req.params.id);
    const query = z.object({
      prospectId: campaignIdentifier,
      stepNumber: z.coerce.number().int().min(1).max(5),
    }).safeParse(req.query);
    if (!id.success || !query.success) { res.status(400).json({ error: "Choose a campaign, prospect and email step" }); return; }
    const campaign = await services.store.find(id.data);
    const prospect = await services.store.findProspect(id.data, query.data.prospectId);
    const step = campaign?.steps.find(value => value.stepNumber === query.data.stepNumber);
    if (!campaign || !prospect || !step) { res.status(404).json({ error: "Campaign, prospect or step not found" }); return; }
    try {
      res.json({ preview: { ...renderStep(step, prospect), stepNumber: step.stepNumber, recipient: prospect.email } });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "Could not personalize this email" });
    }
  });
  return router;
}
