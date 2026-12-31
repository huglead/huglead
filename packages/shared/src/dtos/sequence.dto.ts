import {
  SendingAccountKindSchema,
  SequenceStatusSchema,
  SequenceStepShapesSchema,
} from "@huglead/storage-values";
import * as z from "zod";

export type {
  SequenceStatus,
  SequenceStep,
  SequenceStepType,
  SequenceTemplate,
  SplitSequenceStep,
} from "@huglead/storage-values";

const PeopleCountSchema = z.int().nonnegative();

const SequenceNumbersSchema = z.object({
  leads: PeopleCountSchema.describe("Everybody who came into the sequence"),
  contacted: PeopleCountSchema,
  invited: PeopleCountSchema.describe("Whom an invitation on LinkedIn went to"),
  accepted: PeopleCountSchema,
  replied: PeopleCountSchema,
});

export type SequenceNumbersDto = z.infer<typeof SequenceNumbersSchema>;

const SequenceSummarySchema = z.object({
  campaignId: z.uuid(),
  status: SequenceStatusSchema.nullable().describe("`null` before a sequence was picked"),
  channels: z.array(SendingAccountKindSchema).describe("What the steps go out on"),
  numbers: SequenceNumbersSchema,
});

export type SequenceSummaryDto = z.infer<typeof SequenceSummarySchema>;

const SequencesSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("off") }),
  z.object({ status: z.literal("on"), campaigns: z.array(SequenceSummarySchema) }),
]);

export type SequencesDto = z.infer<typeof SequencesSchema>;

export const SequencesResponseSchema = z.object({
  success: z.literal(true),
  data: SequencesSchema,
});

export type SequencesResponse = z.infer<typeof SequencesResponseSchema>;

const SequenceSchema = z.object({
  status: SequenceStatusSchema,
  version: z.int().positive().describe("Goes up with every change"),
  steps: SequenceStepShapesSchema,
  canUndo: z.boolean(),
  canRedo: z.boolean(),
  sender: z
    .object({ id: z.string(), name: z.string() })
    .nullable()
    .describe("The member whose accounts send"),
});

export type SequenceDto = z.infer<typeof SequenceSchema>;

export const SequenceResponseSchema = z.object({
  success: z.literal(true),
  data: SequenceSchema.nullable().describe("`null` before a sequence was picked"),
});

export type SequenceResponse = z.infer<typeof SequenceResponseSchema>;

export const PickedSequenceResponseSchema = z.object({
  success: z.literal(true),
  data: SequenceSchema,
});

export type PickedSequenceResponse = z.infer<typeof PickedSequenceResponseSchema>;
