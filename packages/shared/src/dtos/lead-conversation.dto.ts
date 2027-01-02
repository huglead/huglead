import {
  LeadMessageDirectionSchema,
  LeadMessageFailureSchema,
  LeadMessageKindSchema,
  LeadMessageStateSchema,
  LeadRelationSchema,
  MessageChannelSchema,
} from "@huglead/storage-values";
import * as z from "zod";

const LeadConversationMessageSchema = z.object({
  id: z.uuid(),
  direction: LeadMessageDirectionSchema,
  kind: LeadMessageKindSchema.describe(
    "`request` is a connection request on LinkedIn, `first` what Huglead suggested, `step` what a " +
      "sequence sent by itself, and `answer` everything after it",
  ),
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
  failure: LeadMessageFailureSchema.exclude(["note_refused", "relation_changed", "signed_out"])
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

const LeadConnectionSchema = z.object({
  address: z.string().describe("The LinkedIn profile that was read"),
  relation: LeadRelationSchema.nullable().describe(
    "`stranger` can only get a connection request, `requested` has one from the caller, `asked` " +
      "sent one to the caller, `unreachable` can't get either, and null is not known",
  ),
  isAccepted: z.boolean().describe("Whether the lead said yes to the caller's request"),
});

export type LeadConnectionDto = z.infer<typeof LeadConnectionSchema>;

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
  connection: LeadConnectionSchema.nullable().describe(
    "How the caller's own LinkedIn account knows the lead, null while nobody looked",
  ),
});

export type LeadConversationDto = z.infer<typeof LeadConversationSchema>;

export const LeadConversationResponseSchema = z.object({
  success: z.literal(true),
  data: LeadConversationSchema,
});

export type LeadConversationResponse = z.infer<typeof LeadConversationResponseSchema>;
