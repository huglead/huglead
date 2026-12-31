import { SequenceStatusSchema, SequenceTemplateSchema } from "@huglead/storage-values";
import * as z from "zod";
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
