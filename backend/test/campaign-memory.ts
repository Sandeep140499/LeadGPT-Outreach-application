import { randomUUID } from "node:crypto";
import type {
  CampaignInput, CampaignRecord, CampaignStore, ProspectFields, ProspectRecord,
} from "../src/campaigns/types.js";

export class MemoryCampaigns implements CampaignStore {
  campaigns = new Map<string, CampaignRecord>();
  prospects = new Map<string, ProspectRecord>();
  nextCampaign = 1;
  nextProspect = 1;
  async list() {
    return Promise.all([...this.campaigns.values()].map(async value => {
      const { steps, ...base } = structuredClone(value);
      return { ...base, stepCount: steps.length, prospectCount: await this.countProspects(value.id) };
    }));
  }
  async find(id: string) { return structuredClone(this.campaigns.get(id) ?? null); }
  async create(input: CampaignInput) {
    const value: CampaignRecord = {
      ...structuredClone(input), id: (this.nextCampaign++).toString(16).padStart(24, "0"),
      status: "draft", mode: null, revision: randomUUID(), createdAt: new Date(), updatedAt: new Date(),
    };
    this.campaigns.set(value.id, value);
    return structuredClone(value);
  }
  async updateDraft(id: string, revision: string, input: CampaignInput) {
    const current = this.campaigns.get(id);
    if (!current || current.status !== "draft" || current.revision !== revision) return null;
    const updated = { ...current, ...structuredClone(input), revision: randomUUID(), updatedAt: new Date() };
    this.campaigns.set(id, updated);
    return structuredClone(updated);
  }
  async countProspects(campaignId: string) {
    return [...this.prospects.values()].filter(row => row.campaignId === campaignId).length;
  }
  async importProspects(campaignId: string, rows: ProspectFields[]) {
    const inserted = new Set<string>();
    for (const row of rows) {
      if ([...this.prospects.values()].some(value => value.campaignId === campaignId && value.email === row.email)) continue;
      const value: ProspectRecord = {
        ...structuredClone(row), campaignId, id: (this.nextProspect++).toString(16).padStart(24, "0"),
        status: "pending", currentStep: 0, simulatedStep: 0,
      };
      this.prospects.set(value.id, value);
      inserted.add(row.email);
    }
    return inserted;
  }
  async listProspects(campaignId: string, page: number, limit: number) {
    const rows = [...this.prospects.values()].filter(row => row.campaignId === campaignId);
    return { prospects: structuredClone(rows.slice((page - 1) * limit, page * limit)), total: rows.length };
  }
  async findProspect(campaignId: string, id: string) {
    const row = this.prospects.get(id);
    return row?.campaignId === campaignId ? structuredClone(row) : null;
  }
}
