import type { Product } from "@huglead/db";
import { consumeEngineBatch } from "../../src/engine/consumer.js";
import type { EngineMessage, EngineMessageType } from "../../src/engine/messages.js";
import { currentUnpaidRun, type UnpaidRun } from "../../src/engine/preview/unpaid-run.js";
import { subscribeProduct } from "../../src/engine/subscriptions.js";
import { targetingOf } from "../../src/engine/targeting/targeting-change.js";
import { sentJobs } from "./cloudflare-workers.js";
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
    "company.brand": load,
    "lead.contact": load,
    "customer.write": load,
    "digest.send": load,
    "events.plan": load,
    "lead.draft": load,
    "lead.enrich": load,
    "lead.links": load,
    "profile.build": load,
    "query.collect": load,
    "query.poll": load,
    "rejection.changed": load,
    "searches.extend": load,
    "searches.replan": load,
    "signals.grade": load,
    "targeting.apply": load,
    "targeting.settle": load,
  });

  return ran;
}

export async function jobsOf(product: Product): Promise<EngineMessage[]> {
  const { id: productId, organizationId } = product;
  const { query } = await subscribeProduct(phraseQuery(product, `rival ${productId}`), new Date());
  const { id: leadId } = await seedLead(product, { grade: { queryId: query.id } });
  const changedAt = product.updatedAt.toISOString();
  sentJobs.length = 0;

  return [
    { type: "profile.build", productId },
    { type: "customer.write", productId, startedAt: changedAt },
    { type: "searches.extend", productId, round: 2, queryIds: [query.id] },
    { type: "searches.replan", productId, changedAt },
    { type: "events.plan", productId },
    { type: "accounts.sync", productId },
    {
      type: "targeting.apply",
      productId,
      changedAt,
      haveTargetsChanged: true,
      addedCompetitors: [],
      addedKeywords: [],
      removedCompetitors: [],
      removedKeywords: [],
    },
    { type: "targeting.settle", productId, startedAt: changedAt, before: targetingOf(product) },
    { type: "query.poll", queryId: query.id },
    { type: "query.collect", queryId: query.id, externalRunId: "run-1" },
    { type: "signals.grade", productId, signalIds: ["signal-1"] },
    { type: "lead.enrich", leadId },
    { type: "lead.draft", leadId },
    { type: "lead.contact", leadId },
    { type: "lead.links", leadId },
    { type: "company.brand", companyId: "company-1", leadId },
    { type: "rejection.changed", leadId },
    { type: "digest.send", organizationId },
  ];
}
