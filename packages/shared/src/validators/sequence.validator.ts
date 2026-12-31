import { SequenceTemplateSchema } from "@huglead/storage-values";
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
