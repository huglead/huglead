import { BuyingEvent, type CampaignIds } from "@huglead/db";
import { ProductSchema } from "@huglead/shared/dtos";
import {
  ContentNetworkSchema,
  LeadMessageFailureSchema,
  MessageChannelSchema,
} from "@huglead/storage-values";
import * as z from "zod";
import { profileConstants } from "./profile/constants.js";

export const MAX_SIGNALS_PER_GRADE = 20;

const IdSchema = z.string().min(1);

const WaitedForSchema = z.iso.datetime().optional();

const campaignIds = { productId: IdSchema, campaignId: IdSchema.optional() };

function withCampaign<T extends { campaignId?: string; productId: string }>(
  message: T,
): CampaignIds & Omit<T, "campaignId"> {
  return { ...message, campaignId: message.campaignId ?? message.productId };
}

export const TargetingSchema = ProductSchema.pick({
  competitors: true,
  exclusions: true,
  keywords: true,
  targetCompanySizes: true,
  targetCompanyTypes: true,
  targetIndustries: true,
  targetLocations: true,
  targetTitles: true,
}).extend({ trackedEvents: ProductSchema.shape.trackedEvents.nullable() });

export type Targeting = z.infer<typeof TargetingSchema>;

export const EngineMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("profile.build"),
    productId: IdSchema,
    startedAt: z.iso.datetime().optional(),
  }),
  z.object({
    type: z.literal("customer.write"),
    productId: IdSchema,
    startedAt: z.iso.datetime(),
  }),
  z
    .object({
      type: z.literal("searches.extend"),
      ...campaignIds,
      round: z.int().min(2).max(profileConstants.searchRounds),
      queryIds: z.array(IdSchema).min(1),
      waitedFor: WaitedForSchema,
    })
    .transform(withCampaign),
  z
    .object({
      type: z.literal("searches.replan"),
      ...campaignIds,
      changedAt: z.iso.datetime(),
    })
    .transform(withCampaign),
  z
    .object({
      type: z.literal("events.plan"),
      ...campaignIds,
      events: z.array(z.enum(BuyingEvent)).min(1).optional(),
      switchedOn: z.array(z.enum(BuyingEvent)).optional(),
    })
    .transform(withCampaign),
  z
    .object({
      type: z.literal("campaign.start"),
      ...campaignIds,
      startedAt: z.iso.datetime(),
    })
    .transform(withCampaign),
  z.object({ type: z.literal("accounts.sync"), productId: IdSchema }),
  z
    .object({
      type: z.literal("targeting.settle"),
      ...campaignIds,
      startedAt: z.iso.datetime(),
      before: TargetingSchema,
    })
    .transform(withCampaign),
  z
    .object({
      type: z.literal("targeting.apply"),
      ...campaignIds,
      changedAt: z.iso.datetime(),
      addedCompetitors: z.array(z.string()),
      addedKeywords: z.array(z.string()),
      haveTargetsChanged: z.boolean(),
      removedCompetitors: z.array(z.string()),
      removedKeywords: z.array(z.string()),
    })
    .transform(withCampaign),
  z.object({ type: z.literal("query.poll"), queryId: IdSchema }),
  z.object({ type: z.literal("query.collect"), queryId: IdSchema, externalRunId: IdSchema }),
  z
    .object({
      type: z.literal("signals.grade"),
      ...campaignIds,
      signalIds: z.array(IdSchema).min(1).max(MAX_SIGNALS_PER_GRADE),
      waitedFor: WaitedForSchema,
    })
    .transform(withCampaign),
  z.object({
    type: z.literal("lead.enrich"),
    leadId: IdSchema,
    companyWaits: z.int().nonnegative().optional(),
    factsOnly: z.boolean().optional(),
    keepsProfile: z.boolean().optional(),
    waitedFor: WaitedForSchema,
  }),
  z.object({ type: z.literal("lead.draft"), leadId: IdSchema }),
  z.object({ type: z.literal("lead.contact"), leadId: IdSchema }),
  z.object({ type: z.literal("lead.links"), leadId: IdSchema }),
  z.object({
    type: z.literal("lead.recheck"),
    leadId: IdSchema,
    news: z.array(z.string()),
    words: z.array(z.string()).optional(),
    waitedFor: WaitedForSchema,
  }),
  z.object({ type: z.literal("company.brand"), companyId: IdSchema, leadId: IdSchema }),
  z.object({
    type: z.literal("rejection.changed"),
    leadId: IdSchema,
    waitedFor: WaitedForSchema,
  }),
  z.object({ type: z.literal("digest.send"), organizationId: IdSchema }),
  z.object({
    type: z.literal("content.news"),
    organizationId: IdSchema,
    requestedAt: z.iso.datetime(),
  }),
  z.object({
    type: z.literal("content.write"),
    postId: IdSchema,
    networks: z.array(ContentNetworkSchema).min(1),
    startedAt: z.iso.datetime(),
  }),
  z.object({ type: z.literal("content.account"), accountId: IdSchema }),
  z.object({ type: z.literal("content.send"), versionId: IdSchema }),
  z.object({ type: z.literal("content.look"), versionId: IdSchema }),
  z.object({ type: z.literal("sequence.step"), leadStepId: IdSchema }),
  z.object({
    type: z.literal("sending.added"),
    sendingAccountId: IdSchema,
    unipileAccountId: IdSchema,
  }),
  z.object({ type: z.literal("sending.look"), sendingAccountId: IdSchema }),
  z.object({
    type: z.literal("message.look"),
    leadMessageId: IdSchema,
    pressId: IdSchema,
    isLast: z.boolean(),
  }),
  z.object({
    type: z.literal("message.bounced"),
    leadMessageId: IdSchema,
    pressId: IdSchema,
    failure: LeadMessageFailureSchema.extract(["came_back", "wrong_address"]),
  }),
  z.object({
    type: z.literal("message.answered"),
    leadMessageId: IdSchema,
    unipileAccountId: IdSchema,
    folderIds: z.array(z.string()),
    isFromLead: z.boolean(),
    writtenAt: z.iso.datetime({ offset: true }).nullable(),
  }),
  z.object({
    type: z.literal("message.received"),
    answered: z
      .object({
        accountId: IdSchema,
        leadId: IdSchema,
        organizationId: IdSchema,
        sendTo: z.string(),
      })
      .optional(),
    leadMessageId: IdSchema.nullable(),
    reached: z
      .object({
        channel: MessageChannelSchema,
        from: z.union([
          z.object({ emailAddress: IdSchema }),
          z.object({ leadId: IdSchema }),
          z.object({ personId: IdSchema }),
        ]),
        sendingAccountId: IdSchema,
      })
      .nullish(),
    folderIds: z.array(z.string()),
    message: z.object({
      attachmentCount: z.int().nonnegative(),
      date: z.iso.datetime({ offset: true }).nullable(),
      isAutomatic: z.boolean(),
      messageId: z.string().nullable(),
      sendTo: z.string(),
      sentFrom: z.string(),
      subject: z.string().nullable(),
      text: z.string(),
      threadId: z.string().nullable(),
      unipileMessageId: z.string().nullable(),
    }),
  }),
]);

export type EngineMessage = z.infer<typeof EngineMessageSchema>;
export type EngineMessageType = EngineMessage["type"];
export type EngineMessageOf<T extends EngineMessageType> = Extract<EngineMessage, { type: T }>;
