import { BuyingEvent } from "@huglead/db";
import { ProductSchema } from "@huglead/shared/dtos";
import * as z from "zod";
import { profileConstants } from "./profile/constants.js";

export const MAX_SIGNALS_PER_GRADE = 20;

const IdSchema = z.string().min(1);

const WaitedForSchema = z.iso.datetime().optional();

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
  z.object({
    type: z.literal("searches.extend"),
    productId: IdSchema,
    round: z.int().min(2).max(profileConstants.searchRounds),
    queryIds: z.array(IdSchema).min(1),
    waitedFor: WaitedForSchema,
  }),
  z.object({
    type: z.literal("searches.replan"),
    productId: IdSchema,
    changedAt: z.iso.datetime(),
  }),
  z.object({
    type: z.literal("events.plan"),
    productId: IdSchema,
    events: z.array(z.enum(BuyingEvent)).min(1).optional(),
    switchedOn: z.array(z.enum(BuyingEvent)).optional(),
  }),
  z.object({ type: z.literal("accounts.sync"), productId: IdSchema }),
  z.object({
    type: z.literal("targeting.settle"),
    productId: IdSchema,
    startedAt: z.iso.datetime(),
    before: TargetingSchema,
  }),
  z.object({
    type: z.literal("targeting.apply"),
    productId: IdSchema,
    changedAt: z.iso.datetime(),
    addedCompetitors: z.array(z.string()),
    addedKeywords: z.array(z.string()),
    haveTargetsChanged: z.boolean(),
    removedCompetitors: z.array(z.string()),
    removedKeywords: z.array(z.string()),
  }),
  z.object({ type: z.literal("query.poll"), queryId: IdSchema }),
  z.object({ type: z.literal("query.collect"), queryId: IdSchema, externalRunId: IdSchema }),
  z.object({
    type: z.literal("signals.grade"),
    productId: IdSchema,
    signalIds: z.array(IdSchema).min(1).max(MAX_SIGNALS_PER_GRADE),
    waitedFor: WaitedForSchema,
  }),
  z.object({
    type: z.literal("lead.enrich"),
    leadId: IdSchema,
    companyWaits: z.int().nonnegative().optional(),
    factsOnly: z.boolean().optional(),
    waitedFor: WaitedForSchema,
  }),
  z.object({ type: z.literal("lead.draft"), leadId: IdSchema }),
  z.object({ type: z.literal("lead.contact"), leadId: IdSchema }),
  z.object({ type: z.literal("lead.links"), leadId: IdSchema }),
  z.object({ type: z.literal("company.brand"), companyId: IdSchema, leadId: IdSchema }),
  z.object({
    type: z.literal("rejection.changed"),
    leadId: IdSchema,
    waitedFor: WaitedForSchema,
  }),
  z.object({ type: z.literal("digest.send"), organizationId: IdSchema }),
]);

export type EngineMessage = z.infer<typeof EngineMessageSchema>;
export type EngineMessageType = EngineMessage["type"];
export type EngineMessageOf<T extends EngineMessageType> = Extract<EngineMessage, { type: T }>;
