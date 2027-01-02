import {
  LeadStepSkipSchema,
  SendingAccountKindSchema,
  SequenceOutcomeSchema,
  SequencePeopleGroupSchema,
  SequenceStatusSchema,
  SequenceStepShapesSchema,
  SequenceStepTypeSchema,
} from "@huglead/storage-values";
import * as z from "zod";
import {
  LeadHeadSchema,
  LeadSignalSchema,
  LeadTurnSchema,
  TemplateVariableSchema,
} from "./lead.dto.js";

export type {
  LeadStepSkip,
  SequenceOutcome,
  SequencePeopleGroup,
  SequenceStatus,
  SequenceStep,
  SequenceStepType,
  SequenceTemplate,
  SplitSequenceStep,
} from "@huglead/storage-values";

const PeopleCountSchema = z.int().nonnegative();

const SignedOutSchema = z
  .array(SendingAccountKindSchema)
  .describe("Channels of the steps whose sender has to sign in again");

const UnavailableSchema = z
  .array(SendingAccountKindSchema)
  .describe("Channels of the steps that don't work right now, though the sender is signed in");

const IsEditingSchema = z
  .boolean()
  .describe(
    "Whether somebody changes the steps of a started sequence, and nobody goes on meanwhile",
  );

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
  isEditing: IsEditingSchema,
  channels: z.array(SendingAccountKindSchema).describe("What the steps go out on"),
  signedOut: SignedOutSchema,
  unavailable: UnavailableSchema,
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

const DetailsSchema = z.record(TemplateVariableSchema, z.string().nullable());

const SequenceLeadsSchema = z.object({
  checkedLeads: PeopleCountSchema.describe("The ready leads that these numbers are from"),
  knownFor: z.record(TemplateVariableSchema, PeopleCountSchema),
  senderName: z.string().nullable(),
  longest: DetailsSchema.describe("The longest known value of each variable"),
  best: DetailsSchema.nullable().describe("The best ready lead, `null` when there is none"),
});

export type SequenceLeadsDto = z.infer<typeof SequenceLeadsSchema>;

const PeopleByStepSchema = z.record(z.uuid(), PeopleCountSchema);

const SequencePeopleSchema = z.object({
  all: PeopleCountSchema.describe("Everybody who came in: on a step, finished or stopped"),
  stopped: PeopleCountSchema.describe("Whom it was stopped for, in no other count than `all`"),
  steps: PeopleByStepSchema.describe("On each step, by its id"),
  ends: z
    .record(z.string(), PeopleCountSchema)
    .describe("Finished on each path, by the step it belongs to, or `root`"),
  accepted: PeopleByStepSchema.describe("Who accepted the invitation of a step"),
  declined: PeopleByStepSchema.describe("Who didn't accept the invitation of a step in time"),
});

export type SequencePeopleDto = z.infer<typeof SequencePeopleSchema>;

const SequenceSchema = z.object({
  status: SequenceStatusSchema,
  version: z.int().positive().describe("Goes up with every change"),
  steps: SequenceStepShapesSchema,
  canUndo: z.boolean(),
  canRedo: z.boolean(),
  isEditing: IsEditingSchema,
  passed: z
    .array(z.uuid())
    .describe("Steps that leads came to, which keep their place while somebody changes the others"),
  sender: z
    .object({ id: z.string(), name: z.string() })
    .nullable()
    .describe("The member whose accounts send"),
  signedOut: SignedOutSchema,
  unavailable: UnavailableSchema,
  newLeads: PeopleCountSchema.describe("Leads nobody wrote to, who come in next"),
  people: SequencePeopleSchema.describe("Who is where. A step or path without anybody is left out"),
  leads: SequenceLeadsSchema.describe("What your own texts can be filled in with"),
});

export type SequenceDto = z.infer<typeof SequenceSchema>;

export const SequenceResponseSchema = z.object({
  success: z.literal(true),
  data: SequenceSchema.nullable().describe("`null` before a sequence was picked"),
});

export type SequenceResponse = z.infer<typeof SequenceResponseSchema>;

export const ChangedSequenceResponseSchema = z.object({
  success: z.literal(true),
  data: SequenceSchema,
});

export type ChangedSequenceResponse = z.infer<typeof ChangedSequenceResponseSchema>;

const SequencePersonSchema = LeadHeadSchema.pick({
  company: true,
  companyLogoUrl: true,
  hasPerson: true,
  id: true,
  name: true,
  photoUrl: true,
  role: true,
});

export type SequencePersonDto = z.infer<typeof SequencePersonSchema>;

const PeopleGroupSchema = z.object({
  group: SequencePeopleGroupSchema,
  count: PeopleCountSchema.describe("How many the group has, on all pages"),
  people: z.array(
    SequencePersonSchema.extend({
      at: z.iso
        .datetime()
        .nullable()
        .describe("When the next thing happens to them, or the last one did"),
    }),
  ),
});

export type PeopleGroupDto = z.infer<typeof PeopleGroupSchema>;

export const PeopleGroupsResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ groups: z.array(PeopleGroupSchema) }),
});

export type PeopleGroupsResponse = z.infer<typeof PeopleGroupsResponseSchema>;

const eventFields = { id: z.string(), at: z.iso.datetime() };

const SequenceEventSchema = z.discriminatedUnion("kind", [
  z.object({
    ...eventFields,
    kind: z.literal("done"),
    type: SequenceStepTypeSchema,
    subject: z.string().nullable(),
    text: z.string().nullable().describe("What went out, as plain text"),
  }),
  z.object({
    ...eventFields,
    kind: z.literal("skipped"),
    type: SequenceStepTypeSchema,
    reason: LeadStepSkipSchema,
  }),
  z.object({ ...eventFields, kind: z.literal("replied"), text: z.string() }),
  z.object({
    ...eventFields,
    kind: z.enum(["accepted", "known", "declined", "bounced", "finished", "stopped"]),
  }),
]);

export type SequenceEventDto = z.infer<typeof SequenceEventSchema>;

const LeadInSequenceSchema = z.object({
  lead: SequencePersonSchema,
  signal: LeadSignalSchema.nullable().describe("The post that made them a lead"),
  enteredAt: z.iso.datetime(),
  way: z.array(z.uuid()).describe("The steps they came to, in this order"),
  stepId: z.uuid().nullable().describe("Where they are, or were when it was stopped"),
  endLine: z.string().nullable().describe("The path that they finished on"),
  outcome: SequenceOutcomeSchema.nullable().describe("`null` while it goes on"),
  events: z.array(SequenceEventSchema).describe("What happened so far, oldest first"),
  turn: LeadTurnSchema.nullable().describe("What comes next"),
});

export type LeadInSequenceDto = z.infer<typeof LeadInSequenceSchema>;

export const LeadInSequenceResponseSchema = z.object({
  success: z.literal(true),
  data: LeadInSequenceSchema,
});

export type LeadInSequenceResponse = z.infer<typeof LeadInSequenceResponseSchema>;
