import { type ProductAccess, repositories } from "@huglead/db";
import { listCampaignProducts } from "./campaign-product.js";
import { giveUpWriting } from "./content/writing-request.js";
import type { EngineMessage } from "./messages.js";
import { previewConstants, searchingPreviewEndsAfter } from "./preview/constants.js";
import { inUnpaidRun, type UnpaidRun } from "./preview/unpaid-run.js";
import { isEventSearch } from "./profile/buying-events.js";
import { dropRemovedAccounts, isOwnSearch } from "./profile/own-searches.js";
import { rememberMissed } from "./targeting/missed-changes.js";

type JobAccess = "none" | "paid" | UnpaidRun;

function previewRun(
  { hasNeverPaid, previewEndsAt, productId }: ProductAccess,
  endsAfter: Date,
): UnpaidRun | null {
  return hasNeverPaid && previewEndsAt !== null && previewEndsAt > endsAfter
    ? { kind: "preview", productId, since: previewConstants.countedSince }
    : null;
}

function ifSearching(access: ProductAccess | null): ProductAccess | null {
  return access?.maySearch === true ? access : null;
}

function leadSearchAccess(access: ProductAccess | null, endsAfter: Date): JobAccess {
  if (access === null || access.isPaying) {
    return access === null ? "none" : "paid";
  }

  const run = access.leadCount < previewConstants.leadGoal ? previewRun(access, endsAfter) : null;
  return run ?? "none";
}

function lessonAccess(access: ProductAccess | null): JobAccess {
  if (access?.isPaying === true) {
    return "paid";
  }

  return (access === null ? null : previewRun(access, previewConstants.countedSince)) ?? "none";
}

function analysisAccess(access: ProductAccess | null): JobAccess {
  if (access === null || access.isPaying) {
    return access === null ? "none" : "paid";
  }

  const { hasNeverPaid, isOnboarding, productId, updatedAt: since } = access;
  return hasNeverPaid && isOnboarding ? { kind: "analysis", productId, since } : "none";
}

async function buildAccess(productId: string, now: Date): Promise<JobAccess> {
  const access = ifSearching(await repositories.engineAccess.ofProduct(productId));
  const preview = access === null ? null : previewRun(access, now);

  return preview ?? analysisAccess(access);
}

async function unpaidPollAccess(run: UnpaidRun, queryId: string): Promise<JobAccess> {
  const query = await repositories.signalQuery.findById(queryId);
  const isPaidOnly = query === null || isEventSearch(query) || isOwnSearch(query);

  return isPaidOnly ? "none" : { ...run, queryId };
}

async function pollAccess(queryId: string, now: Date): Promise<JobAccess> {
  const previewEndsAfter = searchingPreviewEndsAfter(now);
  const subscribers = await repositories.engineAccess.ofQuery({ previewEndsAfter, queryId });

  for (const subscriber of subscribers) {
    const access = leadSearchAccess(subscriber, previewEndsAfter);

    if (access !== "none") {
      return access === "paid" ? access : unpaidPollAccess(access, queryId);
    }
  }

  return "none";
}

function paidOnly(access: ProductAccess | null): JobAccess {
  return access?.isPaying === true ? "paid" : "none";
}

async function accessOf(message: EngineMessage, now: Date): Promise<JobAccess> {
  const { engineAccess } = repositories;

  switch (message.type) {
    case "profile.build":
      return buildAccess(message.productId, now);
    case "customer.write":
      return analysisAccess(ifSearching(await engineAccess.ofProduct(message.productId)));
    case "query.poll":
    case "query.collect":
      return pollAccess(message.queryId, now);
    case "signals.grade":
      return leadSearchAccess(
        ifSearching(await engineAccess.ofActiveCampaign(message.campaignId)),
        searchingPreviewEndsAfter(now),
      );
    case "lead.enrich":
      return leadSearchAccess(await engineAccess.ofLead(message.leadId), now);
    case "rejection.changed":
      return lessonAccess(await engineAccess.ofLead(message.leadId));
    case "lead.draft":
    case "lead.contact":
    case "lead.links":
    case "company.brand":
      return paidOnly(await engineAccess.ofLead(message.leadId));
    case "campaign.start":
    case "searches.extend":
    case "searches.replan":
    case "events.plan":
    case "targeting.apply":
      return paidOnly(ifSearching(await engineAccess.ofActiveCampaign(message.campaignId)));
    case "content.news":
      return paidOnly(await engineAccess.ofOrganization(message.organizationId));
    case "content.write":
      return paidOnly(await engineAccess.ofContentPost(message.postId));
    case "sequence.step":
      return paidOnly(await engineAccess.ofLeadStep(message.leadStepId));
    case "accounts.sync":
      return paidOnly(ifSearching(await engineAccess.ofProduct(message.productId)));
    case "content.account":
    case "content.look":
    case "content.send":
    case "digest.send":
    case "lead.recheck":
    case "message.answered":
    case "message.bounced":
    case "message.look":
    case "message.received":
    case "sending.added":
    case "sending.look":
    case "targeting.settle":
      return "paid";
  }
}

export async function dropJob(message: EngineMessage, now: Date = new Date()): Promise<void> {
  if (message.type === "signals.grade") {
    const ungraded = await repositories.signalGrade.listUngraded(message, message.signalIds);
    await repositories.signalGrade.release(ungraded.map(({ id }) => id));
  }

  if (message.type === "query.poll" || message.type === "query.collect") {
    await repositories.signalQuery.makeDueIfNeverRun(message.queryId, now);
  }

  if (message.type === "content.write") {
    await giveUpWriting(message);
  }

  if (message.type === "accounts.sync") {
    for (const product of await listCampaignProducts(message.productId)) {
      await dropRemovedAccounts(product);
    }
  }

  if (
    message.type === "campaign.start" ||
    message.type === "targeting.apply" ||
    message.type === "searches.replan"
  ) {
    await rememberMissed(message);
  }
}

export async function runWithAccess(
  message: EngineMessage,
  work: () => Promise<void>,
): Promise<boolean> {
  const now = new Date();
  const access = await accessOf(message, now);

  if (access === "none") {
    await dropJob(message, now);
    return false;
  }

  await (access === "paid" ? work() : inUnpaidRun(access, work));
  return true;
}
