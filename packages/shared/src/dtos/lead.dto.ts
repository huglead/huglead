import {
  LeadStatusSchema,
  MessageChannelSchema,
  RejectionCodeSchema,
  SequenceStepTypeSchema,
  SignalKindSchema,
  SignalSourceSchema,
} from "@huglead/storage-values";
import * as z from "zod";
import { productLimits } from "../constants/product.constant.js";
import { templateVariables } from "../constants/template-variable.constant.js";
import { visibleTextSchema } from "../validators/visible-text.validator.js";

export {
  foundLeadStatuses,
  LeadStatusSchema,
  RejectionCodeSchema,
  ShownLeadStatusSchema,
  SignalSourceSchema,
} from "@huglead/storage-values";
export type {
  LeadStatus,
  MessageChannel,
  RejectionCode,
  ShownLeadStatus,
  SignalKind,
  SignalSource,
} from "@huglead/storage-values";

export const LeadActivitySchema = z.enum([
  "not_described",
  "needs_description",
  "reading_website",
  "searching",
  "watching",
  "paused",
]);

export type LeadActivity = z.infer<typeof LeadActivitySchema>;

const SetupIssueSchema = z.enum(["delayed", "unreadable_website"]);

export type SetupIssue = z.infer<typeof SetupIssueSchema>;

const LeadCampaignSchema = z.object({ id: z.uuid(), name: z.string() });

export type LeadCampaignDto = z.infer<typeof LeadCampaignSchema>;

export const LeadHeadSchema = z.object({
  id: z.uuid(),
  campaign: LeadCampaignSchema,
  status: LeadStatusSchema,
  score: z.int(),
  foundAt: z.iso.datetime(),
  name: z.string(),
  photoUrl: z.url().nullable().describe("A picture on Huglead's own CDN"),
  role: z.string().nullable(),
  company: z.string().nullable(),
  companyLogoUrl: z.url().nullable().describe("A picture on Huglead's own CDN"),
  hasPerson: z.boolean().describe("Whether a person is known, not only a company or a page"),
  whyNow: z.string().nullable(),
  rejectionCode: RejectionCodeSchema.nullable(),
  rejectionReason: z.string().nullable(),
});

export type LeadHeadDto = z.infer<typeof LeadHeadSchema>;

const LeadSummarySchema = LeadHeadSchema.extend({
  isInSequence: z
    .boolean()
    .optional()
    .describe("Left out without a sequence, or while sequences are off"),
  lacksMessage: z.boolean(),
  signal: z.object({ kind: SignalKindSchema, source: SignalSourceSchema }).nullable(),
  signalCount: z.int().nonnegative(),
});

export type LeadSummaryDto = z.infer<typeof LeadSummarySchema>;

const PreviewLeadSchema = LeadSummarySchema.extend({
  industry: z.string().nullable(),
  location: z.string().nullable(),
});

export type PreviewLeadDto = z.infer<typeof PreviewLeadSchema>;

export const LeadPreviewSchema = z.object({
  status: z.enum(["searching", "done", "failed"]),
  leads: z.array(PreviewLeadSchema),
  photosPending: z.boolean(),
  posts: z.object({ found: z.int().nonnegative(), read: z.int().nonnegative() }),
  retryAt: z.iso.datetime().nullable(),
  searches: z.object({
    done: z.int().nonnegative(),
    planning: z.boolean(),
    sources: z.array(SignalSourceSchema),
    total: z.int().nonnegative(),
  }),
});

export type LeadPreviewDto = z.infer<typeof LeadPreviewSchema>;

export const LeadPreviewResponseSchema = z.object({
  success: z.literal(true),
  data: LeadPreviewSchema.nullable(),
});

export type LeadPreviewResponse = z.infer<typeof LeadPreviewResponseSchema>;

const SearchStartSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("started") }),
  z.object({
    status: z.literal("refused"),
    reason: z.enum(["lead_limit_reached", "limit_reached", "not_allowed", "not_ready"]),
  }),
]);

export type LeadPreviewStartDto = z.infer<typeof SearchStartSchema>;

export const LeadPreviewStartResponseSchema = z.object({
  success: z.literal(true),
  data: SearchStartSchema,
});

export type LeadPreviewStartResponse = z.infer<typeof LeadPreviewStartResponseSchema>;

export type BetaStartDto = z.infer<typeof SearchStartSchema>;

export const BetaStartResponseSchema = z.object({
  success: z.literal(true),
  data: SearchStartSchema,
});

export type BetaStartResponse = z.infer<typeof BetaStartResponseSchema>;

export const LeadSortSchema = z.enum(["score", "found", "contact", "company", "signal", "status"]);

export type LeadSort = z.infer<typeof LeadSortSchema>;

export const SortDirectionSchema = z.enum(["asc", "desc"]);

export type SortDirection = z.infer<typeof SortDirectionSchema>;

export const AiScoreLevelSchema = z.enum(["1", "2", "3"]);

export type AiScoreLevel = z.infer<typeof AiScoreLevelSchema>;

const LeadCountSchema = z.int().nonnegative();

const LeadCountsSchema = z.record(LeadStatusSchema, LeadCountSchema);

const LeadListSchema = z.object({
  activity: LeadActivitySchema,
  setupIssue: SetupIssueSchema.nullable(),
  counts: LeadCountsSchema.describe("Every lead of the organization"),
  matching: LeadCountsSchema.describe("The leads that fit the search, score, source and campaign"),
  inSequence: z
    .object({ count: LeadCountSchema, matching: LeadCountSchema })
    .optional()
    .describe(
      "The leads on a step, in no other count. Left out without a sequence, or while sequences are off",
    ),
  campaigns: z.array(LeadCampaignSchema).describe("Every campaign, oldest first"),
  leads: z.array(LeadSummarySchema),
  page: z.int().positive(),
  pageSize: z.int().positive(),
  total: z.int().nonnegative(),
});

export type LeadListDto = z.infer<typeof LeadListSchema>;

export const LeadListResponseSchema = z.object({
  success: z.literal(true),
  data: LeadListSchema,
});

export type LeadListResponse = z.infer<typeof LeadListResponseSchema>;

export const LeadCountResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ count: z.int().nonnegative() }),
});

export type LeadCountResponse = z.infer<typeof LeadCountResponseSchema>;

const LicenseProblemSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("expired"), expiresOn: z.iso.date() }),
  z.object({ status: z.literal("invalid"), expiresOn: z.null() }),
]);

export type LicenseProblemDto = z.infer<typeof LicenseProblemSchema>;

const LeadUsageSchema = z.object({
  found: z
    .int()
    .nonnegative()
    .describe(
      "The people checked for the account, fitting or not, more than the limit when a license key once lifted it",
    ),
  license: LicenseProblemSchema.nullable().describe(
    "Why the key in LICENSE_KEY does not lift the limit, null when it does or there is none",
  ),
  limit: z.int().positive().nullable().describe("Null when no limit applies"),
});

export type LeadUsageDto = z.infer<typeof LeadUsageSchema>;

export const LeadUsageResponseSchema = z.object({
  success: z.literal(true),
  data: LeadUsageSchema,
});

export type LeadUsageResponse = z.infer<typeof LeadUsageResponseSchema>;

export const LeadSignalSchema = z.object({
  id: z.uuid(),
  kind: SignalKindSchema,
  source: SignalSourceSchema,
  postedAt: z.iso.datetime(),
  text: z.string().nullable(),
  url: z.url().nullable(),
  whyNow: z.string().nullable(),
});

export type LeadSignalDto = z.infer<typeof LeadSignalSchema>;

export const LeadMessageSchema = z.object({
  channel: MessageChannelSchema,
  sendTo: z.string().nullable(),
  sent: z.boolean(),
  subject: z.string().nullable(),
  text: z.string(),
});

export type LeadMessageDto = z.infer<typeof LeadMessageSchema>;

export const TemplateVariableSchema = z.enum(templateVariables);

export const TemplateIssueSchema = z.object({
  missing: z.array(TemplateVariableSchema),
  tooLong: z.array(
    z.object({
      channel: MessageChannelSchema,
      length: z.int().positive(),
      maxLength: z.int().positive(),
    }),
  ),
});

export type TemplateIssueDto = z.infer<typeof TemplateIssueSchema>;

const LeadDraftStateSchema = z.enum(["drafting", "failed", "limit_reached"]);

export type LeadDraftState = z.infer<typeof LeadDraftStateSchema>;

const LeadCompanySchema = z.object({
  name: z.string(),
  logoUrl: z.url().nullable().describe("A picture on Huglead's own CDN"),
  description: z.string().nullable(),
  website: z.url().nullable(),
  linkedinUrl: z.url().nullable(),
  xUrl: z.url().nullable(),
  industry: z.string().nullable(),
  size: z.string().nullable().describe('A headcount, such as "42", "11-50" or "10001+"'),
  location: z.string().nullable(),
});

export type LeadCompanyDto = z.infer<typeof LeadCompanySchema>;

const LeadProfileSchema = z.object({
  url: z.url(),
  username: z.string().nullable().describe("Null when the address holds an id instead of a name"),
});

export type LeadProfileDto = z.infer<typeof LeadProfileSchema>;

const LeadProfilesSchema = z.object({
  linkedin: LeadProfileSchema.nullable(),
  reddit: LeadProfileSchema.nullable(),
  x: LeadProfileSchema.nullable(),
});

export type LeadProfilesDto = z.infer<typeof LeadProfilesSchema>;

const CompanyLookupStateSchema = z.enum(["searching"]);

export type CompanyLookupState = z.infer<typeof CompanyLookupStateSchema>;

const ContactSearchStateSchema = z.enum([
  "available",
  "not_offered",
  "needs_details",
  "searching",
  "not_found",
  "wrong_person",
  "no_email",
  "failed",
  "limit_reached",
]);

export type ContactSearchState = z.infer<typeof ContactSearchStateSchema>;

const LeadEmailAtSchema = z.object({
  kind: z
    .enum(["company", "other_company", "unconfirmed", "mailbox"])
    .describe(
      "`company` for the company the lead shows, `other_company` for another one, `unconfirmed` " +
        "while the lead's company or its website is unknown, `mailbox` for a private address",
    ),
  name: z.string().describe("The company's name, or the domain where Huglead knows no name"),
});

export type LeadEmailAtDto = z.infer<typeof LeadEmailAtSchema>;

const LeadContactSchema = z.object({
  canTypeCompany: z.boolean().describe("False where Huglead knows the company itself"),
  edited: z
    .object({
      company: z.string().nullable(),
      email: z.string().nullable(),
      linkedinUrl: z.url().nullable(),
      location: z.string().nullable(),
      name: z.string().nullable(),
      position: z.string().nullable(),
      xUrl: z.url().nullable(),
    })
    .describe("What the organization typed, null where Huglead's own finding is shown"),
  email: z.string().nullable(),
  emailAt: LeadEmailAtSchema.nullable().describe(
    "Whose address the email is, null without one and for an email that somebody typed",
  ),
  foundFrom: z
    .enum(["added_details", "company", "name_and_company", "own_site"])
    .nullable()
    .describe("Set for a person whom Huglead found and who can be taken off the lead again"),
  foundThrough: z
    .string()
    .nullable()
    .describe("With `own_site`: the site or product that the person calls their own"),
  isCompanyOnly: z.boolean().describe("Whether a search looks for someone at the company"),
  site: z
    .object({ email: z.string(), url: z.url() })
    .nullable()
    .describe(
      "The general inbox of the site the person shared, null while their own email is known. " +
        "It is the site's address, not the person's",
    ),
  suggestedProfileUrl: z
    .url()
    .nullable()
    .describe("A profile the person names in their own bio, for the user to check"),
});

export type LeadContactDto = z.infer<typeof LeadContactSchema>;

export const LeadTurnSchema = z.object({
  type: SequenceStepTypeSchema.describe("The step that the lead is on"),
  isAsked: z.boolean().describe("Whether it is done and waits for an answer until `at`"),
  at: z.iso.datetime(),
});

export type LeadTurnDto = z.infer<typeof LeadTurnSchema>;

export const SequenceHoldSchema = z.enum(["paused", "signed_out", "unavailable", "editing"]);

export type SequenceHold = z.infer<typeof SequenceHoldSchema>;

const LeadSequenceSchema = z.object({
  campaignId: z.uuid(),
  isRunning: z.boolean().describe("Whether the lead is on a step"),
  turn: LeadTurnSchema.extend({
    heldBy: SequenceHoldSchema.nullable().describe("What stops everybody, in place of the time"),
  }).nullable(),
});

export type LeadSequenceDto = z.infer<typeof LeadSequenceSchema>;

const LeadDetailsSchema = LeadHeadSchema.extend({
  companyDetails: LeadCompanySchema.nullable(),
  companyLookup: CompanyLookupStateSchema.nullable(),
  contact: LeadContactSchema,
  contactSearch: ContactSearchStateSchema.nullable(),
  draft: LeadDraftStateSchema.nullable(),
  location: z.string().nullable(),
  messages: z.array(LeadMessageSchema),
  profiles: LeadProfilesSchema,
  sequence: LeadSequenceSchema.nullable()
    .optional()
    .describe(
      "`null` for a lead who never came into one. Left out for others while sequences are off",
    ),
  signals: z.array(LeadSignalSchema),
  templateIssue: TemplateIssueSchema.nullable(),
});

export type LeadDetailsDto = z.infer<typeof LeadDetailsSchema>;

export const LeadResponseSchema = z.object({
  success: z.literal(true),
  data: LeadDetailsSchema,
});

export type LeadResponse = z.infer<typeof LeadResponseSchema>;

export const OpenLeadSchema = z.object({
  retry: z.boolean().default(false).describe("Whether a draft that failed is written again"),
});

export type OpenLeadBody = z.infer<typeof OpenLeadSchema>;

export const SettableLeadStatusSchema = LeadStatusSchema.exclude(["new", "hidden"]);

export type SettableLeadStatus = z.infer<typeof SettableLeadStatusSchema>;

export const SetLeadStatusSchema = z.object({ status: SettableLeadStatusSchema });

export const RejectLeadSchema = z.union([
  z.object({ reason: RejectionCodeSchema.nullable() }),
  z.object({
    reason: z.literal("other"),
    note: visibleTextSchema(productLimits.rejectionNote.MAX_LENGTH).describe(
      "Why the lead is not a fit, in the founder's own words",
    ),
  }),
]);

export type RejectLeadBody = z.infer<typeof RejectLeadSchema>;

export const MarkLeadSentSchema = z.object({
  channel: MessageChannelSchema.optional().describe("Where it was sent, left out when unknown"),
  text: visibleTextSchema(productLimits.sentText.MAX_LENGTH)
    .optional()
    .describe("The text that was sent, left out when unknown"),
});

export type MarkLeadSentBody = z.infer<typeof MarkLeadSentSchema>;
