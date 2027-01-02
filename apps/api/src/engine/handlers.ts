import type { EngineMessageOf, EngineMessageType } from "./messages.js";

export type UnfinishedJob = "no_message" | "waiting";

export type JobHandler<T extends EngineMessageType> = (
  message: EngineMessageOf<T>,
) => Promise<UnfinishedJob | undefined> | Promise<void>;

export type JobHandlers = { readonly [T in EngineMessageType]?: () => Promise<JobHandler<T>> };

export const jobHandlers: JobHandlers = {
  "profile.build": async () => (await import("./jobs/build-profile.job.js")).buildProfileJob,
  "customer.write": async () => (await import("./jobs/write-customer.job.js")).writeCustomerJob,
  "searches.extend": async () => (await import("./jobs/extend-searches.job.js")).extendSearchesJob,
  "searches.replan": async () => (await import("./jobs/replan-searches.job.js")).replanSearchesJob,
  "events.plan": async () => (await import("./jobs/plan-events.job.js")).planEventsJob,
  "campaign.start": async () => (await import("./jobs/start-campaign.job.js")).startCampaignJob,
  "accounts.sync": async () => (await import("./jobs/sync-accounts.job.js")).syncAccountsJob,
  "targeting.settle": async () =>
    (await import("./jobs/settle-targeting.job.js")).settleTargetingJob,
  "targeting.apply": async () => (await import("./jobs/apply-targeting.job.js")).applyTargetingJob,
  "query.poll": async () => (await import("./jobs/run-query.job.js")).pollQueryJob,
  "query.collect": async () => (await import("./jobs/run-query.job.js")).collectQueryJob,
  "signals.grade": async () => (await import("./jobs/grade-signals.job.js")).gradeSignalsJob,
  "lead.enrich": async () => (await import("./jobs/enrich-lead.job.js")).enrichLeadJob,
  "lead.draft": async () => (await import("./jobs/draft-lead.job.js")).draftLeadJob,
  "lead.contact": async () => (await import("./jobs/lead-contact.job.js")).leadContactJob,
  "lead.links": async () => (await import("./jobs/lead-links.job.js")).leadLinksJob,
  "lead.recheck": async () => (await import("./jobs/recheck-lead.job.js")).recheckLeadJob,
  "company.brand": async () => (await import("./jobs/company-brand.job.js")).companyBrandJob,
  "rejection.changed": async () =>
    (await import("./jobs/rejection-changed.job.js")).rejectionChangedJob,
  "digest.send": async () => (await import("./jobs/send-digest.job.js")).sendDigestJob,
  "content.news": async () => (await import("./jobs/content-news.job.js")).contentNewsJob,
  "content.write": async () => (await import("./jobs/content-write.job.js")).contentWriteJob,
  "content.account": async () => (await import("./jobs/content-account.job.js")).contentAccountJob,
  "content.send": async () => (await import("./jobs/content-version.job.js")).sendVersionJob,
  "content.look": async () => (await import("./jobs/content-version.job.js")).lookAtVersionJob,
  "sequence.step": async () => (await import("./jobs/sequence-step.job.js")).sequenceStepJob,
  "sending.added": async () => (await import("./jobs/sending-account.job.js")).accountAddedJob,
  "sending.look": async () => (await import("./jobs/sending-account.job.js")).lookAtAccountJob,
  "message.look": async () => (await import("./jobs/lead-message.job.js")).lookForMessageJob,
  "message.bounced": async () => (await import("./jobs/lead-message.job.js")).messageBouncedJob,
  "message.answered": async () => (await import("./jobs/lead-message.job.js")).messageAnsweredJob,
  "message.received": async () => (await import("./jobs/lead-message.job.js")).messageReceivedJob,
};
