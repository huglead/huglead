import { SequenceTemplateSchema } from "@huglead/storage-values";
import * as z from "zod";

export const PickSequenceBodySchema = z.object({
  template: SequenceTemplateSchema.describe("The ready-made sequence to start from"),
  version: z
    .int()
    .nonnegative()
    .describe("The version the caller saw, 0 before a sequence was picked"),
});

export type PickSequenceBody = z.infer<typeof PickSequenceBodySchema>;
