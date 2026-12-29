import {
  BillingIntervalSchema,
  CampaignStatusSchema,
  LeadEventTypeSchema,
  LeadMessageDirectionSchema,
  LeadMessageFailureSchema,
  LeadMessageKindSchema,
  LeadMessageStateSchema,
  LeadRelationSchema,
  LeadStatusSchema,
  MessageChannelSchema,
  OrganizationPlanKeySchema,
  OrganizationPlanStatusSchema,
  OrganizationRoleSchema,
  ProductQueryOriginSchema,
  ProductStatusSchema,
  SendingAccountKindSchema,
  SendingAccountStatusSchema,
  SignalKindSchema,
  SignalQueryStatusSchema,
  SignalSourceSchema,
  UsageProviderSchema,
} from "@huglead/storage-values";
import {
  BillingInterval,
  CampaignStatus,
  LeadEventType,
  LeadMessageDirection,
  LeadMessageFailure,
  LeadMessageKind,
  LeadMessageState,
  LeadRelation,
  LeadStatus,
  MessageChannel,
  OrganizationPlan,
  OrganizationRole,
  OrganizationSubscriptionStatus,
  ProductQueryOrigin,
  ProductStatus,
  SendingAccountKind,
  SendingAccountStatus,
  SignalKind,
  SignalQueryStatus,
  SignalSource,
  UsageProvider,
} from "@prisma/client";
import { describe, expect, it } from "vitest";
import type { ZodEnum } from "zod";

const compatibilities = [
  ["BillingInterval", BillingInterval, BillingIntervalSchema],
  ["CampaignStatus", CampaignStatus, CampaignStatusSchema],
  ["LeadEventType", LeadEventType, LeadEventTypeSchema],
  ["LeadMessageDirection", LeadMessageDirection, LeadMessageDirectionSchema],
  ["LeadMessageFailure", LeadMessageFailure, LeadMessageFailureSchema],
  ["LeadMessageKind", LeadMessageKind, LeadMessageKindSchema],
  ["LeadMessageState", LeadMessageState, LeadMessageStateSchema],
  ["LeadRelation", LeadRelation, LeadRelationSchema],
  ["LeadStatus", LeadStatus, LeadStatusSchema],
  ["MessageChannel", MessageChannel, MessageChannelSchema],
  ["ProductQueryOrigin", ProductQueryOrigin, ProductQueryOriginSchema],
  ["ProductStatus", ProductStatus, ProductStatusSchema],
  ["SendingAccountKind", SendingAccountKind, SendingAccountKindSchema],
  ["SendingAccountStatus", SendingAccountStatus, SendingAccountStatusSchema],
  ["SignalKind", SignalKind, SignalKindSchema],
  ["SignalQueryStatus", SignalQueryStatus, SignalQueryStatusSchema],
  ["SignalSource", SignalSource, SignalSourceSchema],
  ["OrganizationPlan", OrganizationPlan, OrganizationPlanKeySchema],
  ["OrganizationSubscriptionStatus", OrganizationSubscriptionStatus, OrganizationPlanStatusSchema],
  ["OrganizationRole", OrganizationRole, OrganizationRoleSchema],
  ["UsageProvider", UsageProvider, UsageProviderSchema],
] as const satisfies ReadonlyArray<readonly [string, Record<string, string>, ZodEnum]>;

describe("storage-value compatibility with Prisma enums", () => {
  it.each(compatibilities)("keeps %s in exact lockstep", (_name, prismaEnum, schema) => {
    expect([...schema.options].sort()).toEqual(Object.values(prismaEnum).sort());
  });
});
