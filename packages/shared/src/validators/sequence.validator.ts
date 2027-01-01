import {
  SequencePeopleGroupSchema,
  SequenceStatusSchema,
  SequenceTemplateSchema,
} from "@huglead/storage-values";
import * as z from "zod";
import { ROOT_LINE } from "../sequence/reading.js";
import { SequenceStepsSchema } from "../sequence/schema.js";

export const PickSequenceBodySchema = z.object({
  template: SequenceTemplateSchema.describe("The ready-made sequence to start from"),
  version: z
    .int()
    .nonnegative()
    .describe("The version the caller saw, 0 before a sequence was picked"),
});

export type PickSequenceBody = z.infer<typeof PickSequenceBodySchema>;

export const SequenceVersionBodySchema = z.object({
  version: z.int().positive().describe("The version the caller saw"),
});

export type SequenceVersionBody = z.infer<typeof SequenceVersionBodySchema>;

export const ChangeSequenceBodySchema = SequenceVersionBodySchema.extend({
  steps: SequenceStepsSchema.describe("All steps of the sequence"),
});

export type ChangeSequenceBody = z.infer<typeof ChangeSequenceBodySchema>;

function isTimeZone(timeZone: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const StartSequenceBodySchema = SequenceVersionBodySchema.extend({
  timeZone: z
    .string()
    .max(100)
    .refine(isTimeZone, "Unknown time zone")
    .describe("The IANA time zone of the caller, where mornings start at 9:00"),
});

export type StartSequenceBody = z.infer<typeof StartSequenceBodySchema>;

export const SequenceStatusBodySchema = z.object({
  status: SequenceStatusSchema.exclude(["draft"]),
});

export type SequenceStatusBody = z.infer<typeof SequenceStatusBodySchema>;

export const SequencePeopleQuerySchema = z
  .object({
    all: z.literal("true").optional().describe("Everybody who came in"),
    end: z
      .union([z.literal(ROOT_LINE), z.uuid()])
      .optional()
      .describe("Who finished on a path: `root`, or the id of the step it belongs to"),
    step: z.uuid().optional().describe("Who is on a step, skipped it or was stopped there"),
    group: SequencePeopleGroupSchema.optional().describe("One group alone, for its next page"),
    page: z.coerce.number().int().positive().max(1000).default(1),
  })
  .refine(
    ({ all, end, step }) => [all, end, step].filter((place) => place !== undefined).length === 1,
    "Name one of step, end and all",
  );

export type SequencePeopleQuery = z.infer<typeof SequencePeopleQuerySchema>;

export const LeadSequenceBodySchema = z.object({
  isStopped: z
    .boolean()
    .describe("False brings back a lead whom it was stopped for within the last minute"),
});

export type LeadSequenceBody = z.infer<typeof LeadSequenceBodySchema>;

export const SeedSequenceE2eBodySchema = z.object({ campaignId: z.uuid() });

export type SeedSequenceE2eBody = z.infer<typeof SeedSequenceE2eBodySchema>;

export const RunLeadStepE2eBodySchema = z.object({ leadId: z.uuid() });

export type RunLeadStepE2eBody = z.infer<typeof RunLeadStepE2eBodySchema>;
