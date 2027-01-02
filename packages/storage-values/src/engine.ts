import * as z from "zod";

export const SignalSourceSchema = z.enum(["reddit", "x", "linkedin", "web"]);
export type SignalSource = z.infer<typeof SignalSourceSchema>;
export const SignalSource = SignalSourceSchema.enum;

export const SignalKindSchema = z.enum([
  "asking",
  "complaining",
  "describing",
  "engaging",
  "engaging_own",
  "hiring",
  "funding",
  "launch",
  "job_change",
]);
export type SignalKind = z.infer<typeof SignalKindSchema>;
export const SignalKind = SignalKindSchema.enum;

export const BuyingEventSchema = z.enum([
  "job_change",
  "decision_maker",
  "funding",
  "job_opening",
  "hiring_surge",
]);
export type BuyingEvent = z.infer<typeof BuyingEventSchema>;
export const BuyingEvent = BuyingEventSchema.enum;

export const SignalQueryStatusSchema = z.enum(["active", "stopped"]);
export type SignalQueryStatus = z.infer<typeof SignalQueryStatusSchema>;
export const SignalQueryStatus = SignalQueryStatusSchema.enum;

export const ProductStatusSchema = z.enum(["building", "needs_description", "ready", "paused"]);
export type ProductStatus = z.infer<typeof ProductStatusSchema>;
export const ProductStatus = ProductStatusSchema.enum;

export const CampaignStatusSchema = z.enum(["active", "paused"]);
export type CampaignStatus = z.infer<typeof CampaignStatusSchema>;
export const CampaignStatus = CampaignStatusSchema.enum;

export const ProductQueryOriginSchema = z.enum(["planned", "keyword", "competitor", "own"]);
export type ProductQueryOrigin = z.infer<typeof ProductQueryOriginSchema>;
export const ProductQueryOrigin = ProductQueryOriginSchema.enum;

export const LeadStatusSchema = z.enum([
  "new",
  "ready",
  "contacted",
  "replied",
  "meeting",
  "won",
  "rejected",
  "hidden",
]);
export type LeadStatus = z.infer<typeof LeadStatusSchema>;
export const LeadStatus = LeadStatusSchema.enum;
export const foundLeadStatuses: readonly LeadStatus[] = LeadStatusSchema.exclude([
  "rejected",
  "hidden",
]).options;

export const ShownLeadStatusSchema = z.enum([...LeadStatusSchema.options, "in_sequence"]);
export type ShownLeadStatus = z.infer<typeof ShownLeadStatusSchema>;

export const RejectionCodeSchema = z.enum(["wrong_role", "wrong_industry", "wrong_location"]);
export type RejectionCode = z.infer<typeof RejectionCodeSchema>;
export const RejectionCode = RejectionCodeSchema.enum;

export const LeadEventTypeSchema = z.enum([
  "created",
  "ready",
  "contacted",
  "replied",
  "meeting",
  "won",
  "rejected",
  "note",
]);
export type LeadEventType = z.infer<typeof LeadEventTypeSchema>;
export const LeadEventType = LeadEventTypeSchema.enum;

export const MessageChannelSchema = z.enum(["reply", "direct", "email"]);
export type MessageChannel = z.infer<typeof MessageChannelSchema>;
export const MessageChannel = MessageChannelSchema.enum;

export const UsageProviderSchema = z.enum([
  "context_dev",
  "socialdata",
  "treg",
  "apify",
  "openrouter",
]);
export type UsageProvider = z.infer<typeof UsageProviderSchema>;
export const UsageProvider = UsageProviderSchema.enum;

const XHandleSchema = z.string().regex(/^\w+$/);

export const SignalQuerySpecSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("phrase"),
    phrase: z
      .string()
      .trim()
      .max(200)
      .regex(/[\p{L}\p{N}]/u),
  }),
  z.object({ type: z.literal("competitor"), domain: z.string().min(1), linkedinUrl: z.url() }),
  z.object({ type: z.literal("followers"), domain: z.string().min(1), xHandle: XHandleSchema }),
  z.object({
    type: z.literal("people"),
    productId: z.string().min(1),
    campaignId: z.string().min(1).optional(),
    event: BuyingEventSchema.extract(["job_change", "decision_maker"]),
    titles: z.array(z.string().min(1)),
    industries: z.array(z.string().min(1)),
    companySizes: z.array(z.string().min(1)),
    locations: z.array(z.string().min(1)),
  }),
  z.object({
    type: z.literal("jobs"),
    productId: z.string().min(1),
    campaignId: z.string().min(1).optional(),
    search: z.string().min(1),
    location: z.string().min(1).nullable(),
  }),
  z.object({
    type: z.literal("own_posts"),
    productId: z.string().min(1),
    linkedinUrl: z.url(),
  }),
  z.object({
    type: z.literal("own_mentions"),
    productId: z.string().min(1),
    xHandle: XHandleSchema,
  }),
  z.object({
    type: z.literal("own_followers"),
    productId: z.string().min(1),
    xHandle: XHandleSchema,
  }),
  z.object({
    type: z.literal("own_page_followers"),
    productId: z.string().min(1),
    linkedinUrl: z.url(),
  }),
]);
export type SignalQuerySpec = z.infer<typeof SignalQuerySpecSchema>;

export const ProductCompetitorSchema = z.object({
  name: z.string().min(1),
  domain: z.string().min(1).nullable(),
  linkedinUrl: z.url().nullable(),
  xHandle: XHandleSchema.nullable().default(null),
  logoUrl: z.url().nullable().default(null),
});
export type ProductCompetitor = z.infer<typeof ProductCompetitorSchema>;

export const CampaignGoalSchema = z.enum(["conversations", "meetings"]);
export type CampaignGoal = z.infer<typeof CampaignGoalSchema>;
export const CampaignGoal = CampaignGoalSchema.enum;

export const MessageToneSchema = z.enum(["professional", "conversational", "direct"]);
export type MessageTone = z.infer<typeof MessageToneSchema>;

export const MessageModeSchema = z.enum(["ai", "template"]);
export type MessageMode = z.infer<typeof MessageModeSchema>;
export const MessageMode = MessageModeSchema.enum;

const accountShape = {
  companyLinkedinUrl: z.url().nullable().default(null),
  companyXHandle: XHandleSchema.nullable().default(null),
  personalLinkedinUrl: z.url().nullable().default(null),
  personalXHandle: XHandleSchema.nullable().default(null),
};

const OwnAccountNameSchema = z.object(accountShape).keyof();
export type OwnAccountName = z.infer<typeof OwnAccountNameSchema>;
export const ownAccountNames = OwnAccountNameSchema.options;

export const OwnAccountsSchema = z.object({
  ...accountShape,
  confirmed: z.array(OwnAccountNameSchema).default([]),
});
export type OwnAccounts = z.infer<typeof OwnAccountsSchema>;

export const LeadMessageSchema = z.object({
  subject: z.string().nullable(),
  text: z.string().min(1),
  templateVersion: z.int().positive(),
});
export type LeadMessage = z.infer<typeof LeadMessageSchema>;

export const LeadMessagesSchema = z.partialRecord(MessageChannelSchema, LeadMessageSchema);
export type LeadMessages = z.infer<typeof LeadMessagesSchema>;

export const ContactSearchesSchema = z.record(
  z.string(),
  z.object({
    at: z.iso.datetime(),
    nextPersonId: z.string().optional(),
    personId: z.string().nullable(),
    unfinishedAt: z.enum(["account", "bio", "site", "unread", "web"]).optional(),
  }),
);
export type ContactSearches = z.infer<typeof ContactSearchesSchema>;

export const SendingAccountKindSchema = z.enum(["linkedin", "email"]);
export type SendingAccountKind = z.infer<typeof SendingAccountKindSchema>;
export const SendingAccountKind = SendingAccountKindSchema.enum;

export const SendingAccountStatusSchema = z.enum([
  "running",
  "disconnected",
  "errored",
  "partial",
  "degraded",
  "locked",
]);
export type SendingAccountStatus = z.infer<typeof SendingAccountStatusSchema>;
export const SendingAccountStatus = SendingAccountStatusSchema.enum;

export const LeadMessageDirectionSchema = z.enum(["outgoing", "incoming"]);
export type LeadMessageDirection = z.infer<typeof LeadMessageDirectionSchema>;
export const LeadMessageDirection = LeadMessageDirectionSchema.enum;

export const LeadMessageKindSchema = z.enum(["request", "first", "answer", "step"]);
export type LeadMessageKind = z.infer<typeof LeadMessageKindSchema>;
export const LeadMessageKind = LeadMessageKindSchema.enum;

export const LeadMessageStateSchema = z.enum([
  "sending",
  "sent",
  "failed",
  "unconfirmed",
  "not_found",
  "unchecked",
  "bounced",
  "received",
]);
export type LeadMessageState = z.infer<typeof LeadMessageStateSchema>;
export const LeadMessageState = LeadMessageStateSchema.enum;

export const LeadMessageFailureSchema = z.enum([
  "refused",
  "signed_out",
  "limit_reached",
  "unavailable",
  "wrong_address",
  "came_back",
  "post_gone",
  "comments_closed",
  "relation_changed",
  "request_limit",
  "asked_recently",
  "note_refused",
]);
export type LeadMessageFailure = z.infer<typeof LeadMessageFailureSchema>;
export const LeadMessageFailure = LeadMessageFailureSchema.enum;

export const LeadRelationSchema = z.enum([
  "connected",
  "stranger",
  "requested",
  "asked",
  "unreachable",
]);
export type LeadRelation = z.infer<typeof LeadRelationSchema>;
export const LeadRelation = LeadRelationSchema.enum;

export const ContentNetworkSchema = z.enum(["linkedin", "x"]);
export type ContentNetwork = z.infer<typeof ContentNetworkSchema>;
export const ContentNetwork = ContentNetworkSchema.enum;

export const ContentAccountStatusSchema = z.enum(["active", "signed_out"]);
export type ContentAccountStatus = z.infer<typeof ContentAccountStatusSchema>;
export const ContentAccountStatus = ContentAccountStatusSchema.enum;

export const ContentPostStatusSchema = z.enum(["draft", "scheduled", "out"]);
export type ContentPostStatus = z.infer<typeof ContentPostStatusSchema>;
export const ContentPostStatus = ContentPostStatusSchema.enum;

export const ContentWritingSchema = z.enum(["writing", "ready", "failed"]);
export type ContentWriting = z.infer<typeof ContentWritingSchema>;
export const ContentWriting = ContentWritingSchema.enum;

export const ContentSendStateSchema = z.enum(["idle", "sending", "posted", "failed", "unsure"]);
export type ContentSendState = z.infer<typeof ContentSendStateSchema>;
export const ContentSendState = ContentSendStateSchema.enum;

export const ContentFailureSchema = z.enum(["refused", "signed_out", "unavailable"]);
export type ContentFailure = z.infer<typeof ContentFailureSchema>;
export const ContentFailure = ContentFailureSchema.enum;

export const DomainStatusSchema = z.enum(["ordering", "registering", "active", "stuck", "failed"]);
export type DomainStatus = z.infer<typeof DomainStatusSchema>;
export const DomainStatus = DomainStatusSchema.enum;
