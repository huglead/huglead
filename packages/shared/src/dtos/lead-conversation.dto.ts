import {
  LeadMessageDirectionSchema,
  LeadMessageFailureSchema,
  LeadMessageKindSchema,
  LeadMessageStateSchema,
  MessageChannelSchema,
} from "@huglead/storage-values";
import * as z from "zod";

const LeadConversationMessageSchema = z.object({
  id: z.uuid(),
  direction: LeadMessageDirectionSchema,
  kind: LeadMessageKindSchema,
  channel: MessageChannelSchema,
  subject: z.string().nullable(),
  text: z.string().describe("Plain text, without the older messages quoted below an answer"),
  sendTo: z
    .string()
    .describe("The address it went to, or where the writer of an incoming one wants answers"),
  sentFrom: z.string().nullable().describe("Who wrote an incoming one"),
  occurredAt: z.iso.datetime(),
  isAutomatic: z.boolean().describe("Whether a machine wrote it, such as an out-of-office reply"),
  attachmentCount: z.int().nonnegative().describe("Files that are only in the mailbox"),
  state: LeadMessageStateSchema.describe(
    "`unconfirmed` while Huglead looks for it at the provider, `not_found` once it wasn't there, " +
      "`unchecked` when the look-up itself failed, and `received` for what the lead wrote",
  ),
  failure: LeadMessageFailureSchema.exclude(["signed_out"])
    .nullable()
    .describe(
      "Why the caller's own last press sent nothing, for as long as that still matters, or why a " +
        "bounced message came back",
    ),
  pressId: z.uuid().describe("The press that made it, to name with the next one"),
  canCheck: z
    .boolean()
    .describe("Whether it went from an account the caller still has, so it can be looked up"),
});

export type LeadConversationMessageDto = z.infer<typeof LeadConversationMessageSchema>;

const LeadAnsweringSchema = z.discriminatedUnion("by", [
  z.object({
    by: z.literal("caller"),
    channel: MessageChannelSchema,
    sendTo: z.string().describe("Who gets an answer to the last message"),
  }),
  z.object({ by: z.literal("teammate"), channel: MessageChannelSchema, name: z.string() }),
  z.object({ by: z.literal("nobody"), channel: MessageChannelSchema }),
]);

export type LeadAnsweringDto = z.infer<typeof LeadAnsweringSchema>;

const LeadConversationSchema = z.object({
  messages: z
    .array(LeadConversationMessageSchema)
    .describe("What was sent with Huglead and what came back, oldest first"),
  answering: z
    .array(LeadAnsweringSchema)
    .describe(
      "Who can answer the lead, for each channel the lead wrote on: the member whose account " +
        "started it, and `nobody` once that account isn't connected any more",
    ),
});

export type LeadConversationDto = z.infer<typeof LeadConversationSchema>;

export const LeadConversationResponseSchema = z.object({
  success: z.literal(true),
  data: LeadConversationSchema,
});

export type LeadConversationResponse = z.infer<typeof LeadConversationResponseSchema>;
