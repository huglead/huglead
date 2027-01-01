import { type CampaignProduct, prisma } from "@huglead/db";
import { consumeEngineBatch } from "../../src/engine/consumer.js";
import type { EngineMessage, EngineMessageType } from "../../src/engine/messages.js";
import { currentUnpaidRun, type UnpaidRun } from "../../src/engine/preview/unpaid-run.js";
import { subscribeProduct } from "../../src/engine/subscriptions.js";
import { targetingOf } from "../../src/engine/targeting/targeting-change.js";
import { sentJobs } from "./cloudflare-workers.js";
import { seedPost } from "./content-posts.js";
import { batchOf, delivery } from "./engine-batch.js";
import { seedLead } from "./engine-leads.js";
import { phraseQuery } from "./engine-source.js";

export type JobsRun = Partial<Record<EngineMessageType, UnpaidRun["kind"] | "paid">>;

export async function deliverEach(messages: readonly EngineMessage[]): Promise<JobsRun> {
  const ran: JobsRun = {};
  const load = async () => async (message: EngineMessage) => {
    ran[message.type] = currentUnpaidRun()?.kind ?? "paid";
  };

  await consumeEngineBatch(batchOf(...messages.map((job) => delivery(job.type, job))), {
    "accounts.sync": load,
    "campaign.start": load,
    "company.brand": load,
    "content.look": load,
    "content.news": load,
    "content.send": load,
    "content.write": load,
    "lead.contact": load,
    "customer.write": load,
    "digest.send": load,
    "events.plan": load,
    "lead.draft": load,
    "lead.enrich": load,
    "lead.links": load,
    "lead.recheck": load,
    "profile.build": load,
    "query.collect": load,
    "query.poll": load,
    "rejection.changed": load,
    "searches.extend": load,
    "searches.replan": load,
    "sequence.step": load,
    "signals.grade": load,
    "targeting.apply": load,
    "targeting.settle": load,
  });

  return ran;
}

export async function jobsOf(product: CampaignProduct): Promise<EngineMessage[]> {
  const { campaignId, id: productId, organizationId } = product;
  const { query } = await subscribeProduct(phraseQuery(product, `rival ${campaignId}`), new Date());
  const { id: leadId } = await seedLead(product, { grade: { queryId: query.id } });
  const { id: leadStepId } = await prisma.leadStep.create({
    data: {
      arrivedAt: new Date(),
      campaignId,
      dueAt: new Date(),
      leadId,
      stepId: "s",
      type: "visit",
      waitsUntil: new Date(),
    },
  });
  const changedAt = product.updatedAt.toISOString();
  sentJobs.length = 0;

  return [
    { type: "profile.build", productId },
    { type: "customer.write", productId, startedAt: changedAt },
    { type: "campaign.start", productId, campaignId, startedAt: changedAt },
    { type: "searches.extend", productId, campaignId, round: 2, queryIds: [query.id] },
    { type: "searches.replan", productId, campaignId, changedAt },
    { type: "events.plan", productId, campaignId },
    { type: "accounts.sync", productId },
    {
      type: "targeting.apply",
      productId,
      campaignId,
      changedAt,
      haveTargetsChanged: true,
      addedCompetitors: [],
      addedKeywords: [],
      removedCompetitors: [],
      removedKeywords: [],
    },
    {
      type: "targeting.settle",
      productId,
      campaignId,
      startedAt: changedAt,
      before: targetingOf(product),
    },
    { type: "query.poll", queryId: query.id },
    { type: "query.collect", queryId: query.id, externalRunId: "run-1" },
    { type: "signals.grade", productId, campaignId, signalIds: ["signal-1"] },
    { type: "lead.enrich", leadId },
    { type: "lead.draft", leadId },
    { type: "lead.contact", leadId },
    { type: "lead.links", leadId },
    { type: "lead.recheck", leadId, news: [] },
    { type: "company.brand", companyId: "company-1", leadId },
    { type: "rejection.changed", leadId },
    { type: "digest.send", organizationId },
    { type: "sequence.step", leadStepId },
    { type: "content.look", versionId: "version-1" },
    { type: "content.send", versionId: "version-1" },
    { type: "content.news", organizationId, requestedAt: changedAt },
    {
      type: "content.write",
      networks: ["x"],
      postId: (await seedPost(organizationId, { x: null })).id,
      startedAt: changedAt,
    },
  ];
}
