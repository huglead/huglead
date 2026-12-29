import type {
  EngineMessage,
  EngineMessageOf,
  EngineMessageType,
} from "../../src/engine/messages.js";

type MessageOfEachType = { [T in EngineMessageType]: EngineMessageOf<T> };

export const messageOfType: MessageOfEachType = {
  "profile.build": { type: "profile.build", productId: "product-1" },
  "customer.write": {
    type: "customer.write",
    productId: "product-1",
    startedAt: "2026-12-24T00:00:00.000Z",
  },
  "searches.extend": {
    type: "searches.extend",
    productId: "product-1",
    campaignId: "product-1",
    round: 2,
    queryIds: ["query-1", "query-2"],
  },
  "searches.replan": {
    type: "searches.replan",
    productId: "product-1",
    campaignId: "product-1",
    changedAt: "2026-12-24T00:00:00.000Z",
  },
  "events.plan": { type: "events.plan", productId: "product-1", campaignId: "product-1" },
  "campaign.start": {
    type: "campaign.start",
    productId: "product-1",
    campaignId: "product-1",
    startedAt: "2026-12-24T00:00:00.000Z",
  },
  "accounts.sync": { type: "accounts.sync", productId: "product-1" },
  "targeting.settle": {
    type: "targeting.settle",
    productId: "product-1",
    campaignId: "product-1",
    startedAt: "2026-12-24T00:00:00.000Z",
    before: {
      competitors: [],
      exclusions: [],
      keywords: ["invoice tool"],
      targetCompanySizes: [],
      targetCompanyTypes: [],
      targetIndustries: [],
      targetLocations: [],
      targetTitles: ["Studio owner"],
      trackedEvents: null,
    },
  },
  "targeting.apply": {
    type: "targeting.apply",
    productId: "product-1",
    campaignId: "product-1",
    changedAt: "2026-12-24T00:00:00.000Z",
    addedCompetitors: [],
    addedKeywords: ["invoice tool"],
    haveTargetsChanged: true,
    removedCompetitors: ["rival.example"],
    removedKeywords: [],
  },
  "query.poll": { type: "query.poll", queryId: "query-1" },
  "query.collect": { type: "query.collect", queryId: "query-1", externalRunId: "run-1" },
  "signals.grade": {
    type: "signals.grade",
    productId: "product-1",
    campaignId: "product-1",
    signalIds: ["signal-1", "signal-2"],
  },
  "lead.enrich": { type: "lead.enrich", leadId: "lead-1" },
  "lead.draft": { type: "lead.draft", leadId: "lead-1" },
  "lead.contact": { type: "lead.contact", leadId: "lead-1" },
  "lead.links": { type: "lead.links", leadId: "lead-1" },
  "company.brand": { type: "company.brand", companyId: "company-1", leadId: "lead-1" },
  "rejection.changed": { type: "rejection.changed", leadId: "lead-1" },
  "digest.send": { type: "digest.send", organizationId: "organization-1" },
  "sending.added": {
    type: "sending.added",
    sendingAccountId: "sending-account-1",
    unipileAccountId: "acc_1",
  },
  "message.look": {
    type: "message.look",
    leadMessageId: "message-1",
    pressId: "press-1",
    isLast: false,
  },
  "message.bounced": {
    type: "message.bounced",
    leadMessageId: "message-1",
    pressId: "press-1",
  },
  "sending.look": { type: "sending.look", sendingAccountId: "sending-account-1" },
};

export const allMessages: readonly EngineMessage[] = Object.values(messageOfType);
