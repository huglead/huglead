import * as z from "zod";

export const SequenceStatusSchema = z.enum(["draft", "running", "paused"]);
export type SequenceStatus = z.infer<typeof SequenceStatusSchema>;
export const SequenceStatus = SequenceStatusSchema.enum;

export const SequenceTemplateSchema = z.enum([
  "warm",
  "direct",
  "talk",
  "emails",
  "email_first",
  "both",
  "slow",
  "blank",
]);
export type SequenceTemplate = z.infer<typeof SequenceTemplateSchema>;
export const SequenceTemplate = SequenceTemplateSchema.enum;

export const SequenceStepTypeSchema = z.enum([
  "visit",
  "like",
  "follow",
  "withdraw",
  "comment",
  "connect",
  "message",
  "email",
  "followup",
]);
export type SequenceStepType = z.infer<typeof SequenceStepTypeSchema>;
export const SequenceStepType = SequenceStepTypeSchema.enum;

export const SequenceOutcomeSchema = z.enum([
  "replied",
  "quiet",
  "skipped",
  "declined",
  "done",
  "stopped",
]);
export type SequenceOutcome = z.infer<typeof SequenceOutcomeSchema>;
export const SequenceOutcome = SequenceOutcomeSchema.enum;

export const SequencePeopleGroupSchema = z.enum([
  "next",
  "waiting",
  ...SequenceOutcomeSchema.options,
  "everybody",
]);
export type SequencePeopleGroup = z.infer<typeof SequencePeopleGroupSchema>;

export const LeadStepStateSchema = z.enum(["waiting", "doing", "done", "known", "skipped"]);
export type LeadStepState = z.infer<typeof LeadStepStateSchema>;
export const LeadStepState = LeadStepStateSchema.enum;

export const LeadStepSkipSchema = z.enum([
  "no_profile",
  "no_post",
  "no_invitation",
  "connected",
  "not_invitable",
  "refused",
  "unavailable",
  "no_address",
  "came_back",
  "not_connected",
  "no_thread",
  "not_written",
  "not_sent",
]);
export type LeadStepSkip = z.infer<typeof LeadStepSkipSchema>;
export const LeadStepSkip = LeadStepSkipSchema.enum;

export const LeadStepAnswerSchema = z.enum(["accepted", "replied", "expired", "bounced"]);
export type LeadStepAnswer = z.infer<typeof LeadStepAnswerSchema>;
export const LeadStepAnswer = LeadStepAnswerSchema.enum;

export const SequenceWaitSchema = z.strictObject({
  kind: z.enum(["now", "fixed", "random"]),
  n: z.int().positive(),
  min: z.int().positive(),
  max: z.int().positive(),
  unit: z.enum(["minutes", "hours", "days"]),
});
export type SequenceWait = z.infer<typeof SequenceWaitSchema>;

const stepFields = { id: z.uuid(), wait: SequenceWaitSchema };
const textFields = { mode: z.enum(["ai", "own"]), text: z.string() };
const emailFields = {
  ...textFields,
  format: z.enum(["text", "html"]),
  html: z.string().nullable(),
};
const splitFields = { within: z.int().positive() };

const PlainStepSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...stepFields, type: z.literal("visit") }),
  z.strictObject({ ...stepFields, type: z.literal("like") }),
  z.strictObject({ ...stepFields, type: z.literal("follow") }),
  z.strictObject({ ...stepFields, type: z.literal("withdraw") }),
  z.strictObject({ ...stepFields, ...textFields, type: z.literal("comment") }),
]);
const ConnectStepSchema = z.strictObject({
  ...stepFields,
  ...textFields,
  ...splitFields,
  type: z.literal("connect"),
  note: z.boolean(),
});
const MessageStepSchema = z.strictObject({
  ...stepFields,
  ...textFields,
  ...splitFields,
  type: z.literal("message"),
});
const EmailStepSchema = z.strictObject({
  ...stepFields,
  ...emailFields,
  ...splitFields,
  type: z.literal("email"),
  subject: z.string(),
});
const FollowUpStepSchema = z.strictObject({
  ...stepFields,
  ...emailFields,
  ...splitFields,
  type: z.literal("followup"),
});

type WithSide = Record<"side", SequenceStep[]>;

export type PlainSequenceStep = z.infer<typeof PlainStepSchema>;
export type ConnectSequenceStep = z.infer<typeof ConnectStepSchema> & WithSide;
export type MessageSequenceStep = z.infer<typeof MessageStepSchema> & WithSide;
export type EmailSequenceStep = z.infer<typeof EmailStepSchema> & WithSide;
export type FollowUpSequenceStep = z.infer<typeof FollowUpStepSchema> & WithSide;
export type SplitSequenceStep =
  ConnectSequenceStep | MessageSequenceStep | EmailSequenceStep | FollowUpSequenceStep;
export type SequenceStep = PlainSequenceStep | SplitSequenceStep;

const sideField = { side: z.lazy(() => SequenceStepShapesSchema) };

export const SequenceStepShapesSchema: z.ZodType<SequenceStep[]> = z.array(
  z.discriminatedUnion("type", [
    PlainStepSchema,
    ConnectStepSchema.extend(sideField),
    MessageStepSchema.extend(sideField),
    EmailStepSchema.extend(sideField),
    FollowUpStepSchema.extend(sideField),
  ]),
);
