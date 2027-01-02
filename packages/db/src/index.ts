import type { Prisma } from "@prisma/client";
import { PrismaClient } from "@prisma/client";
import { createLazyPrismaClient } from "./d1-client.js";
import { env } from "./env.js";
import { createRepositories } from "./repositories/index.js";

declare global {
  var __prisma: PrismaClient | undefined;
}

export const prisma: PrismaClient = globalThis.__prisma ?? createLazyPrismaClient();

if (env.NODE_ENV !== "production") {
  globalThis.__prisma = prisma;
}

export const repositories = createRepositories(prisma);

export async function runNonAtomicSequence<T>(
  run: (client: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return run(prisma);
}

export {
  BillingInterval,
  BuyingEvent,
  CampaignGoal,
  CampaignStatus,
  ContentAccountStatus,
  ContentFailure,
  ContentNetwork,
  ContentPostStatus,
  ContentSendState,
  ContentWriting,
  DomainStatus,
  foundLeadStatuses,
  LeadEventType,
  LeadMessageDirection,
  LeadMessageFailure,
  LeadMessageKind,
  LeadMessageState,
  LeadRelation,
  LeadStatus,
  LeadStepAnswer,
  LeadStepSkip,
  LeadStepState,
  MessageChannel,
  MessageMode,
  OrganizationPlan,
  OrganizationRole,
  OrganizationSubscriptionStatus,
  ownAccountNames,
  ProductQueryOrigin,
  ProductStatus,
  RejectionCode,
  SendingAccountKind,
  SendingAccountStatus,
  SequenceOutcome,
  SequenceStatus,
  SequenceStepType,
  SequenceTemplate,
  SignalKind,
  SignalQueryStatus,
  SignalSource,
  UsageProvider,
} from "@huglead/storage-values";
export * from "@prisma/client";
export * from "./constants.js";
export * from "./d1-client.js";
export * from "./d1-columns.js";
export * from "./parse-env.js";
export * from "./repositories/index.js";

export type { CampaignSequence } from "./repositories/campaign-sequence.repository.js";
export type { Campaign } from "./repositories/campaign.repository.js";
export type { CompanyCheck } from "./repositories/company-check.repository.js";
export type { ContentAccount } from "./repositories/content-account.repository.js";
export type { ContentPost } from "./repositories/content-post.repository.js";
export type { ContentSettings } from "./repositories/content-settings.repository.js";
export type { ContentVersion } from "./repositories/content-version.repository.js";
export type { Domain } from "./repositories/domain.repository.js";
export type { LeadConnection } from "./repositories/lead-connection.repository.js";
export type { LeadMessage } from "./repositories/lead-message.repository.js";
export type { LeadStep } from "./repositories/lead-step.repository.js";
export type { Lead } from "./repositories/lead.repository.js";
export type { NewsStory } from "./repositories/news-story.repository.js";
export type { OrganizationInvite } from "./repositories/organization-invite.repository.js";
export type { OrganizationMember } from "./repositories/organization-member.repository.js";
export type {
  OrganizationSubscription,
  OrganizationSubscriptionCreate,
  OrganizationSubscriptionUpdate,
} from "./repositories/organization-subscription.repository.js";
export type { Organization } from "./repositories/organization.repository.js";
export type { Product } from "./repositories/product.repository.js";
export type { SendingAccount } from "./repositories/sending-account.repository.js";
export type { SignalQuery } from "./repositories/signal-query.repository.js";
