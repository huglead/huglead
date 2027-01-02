import type { Organization, OrganizationRole, OrganizationWithViewerAccess } from "@huglead/db";
import {
  ErrorResponseSchema,
  type OrganizationDto,
  type ProductAnalysisDto,
  toOrganizationDto,
  toProductDto,
} from "@huglead/shared/dtos";
import { ContentNetworkSchema } from "@huglead/storage-values";
import * as z from "zod";
import { addRequestLineFields } from "../lib/request-timing.js";
import { publicImageUrl } from "../lib/web/public-image-url.js";
import {
  organizationNeedsOnboarding,
  organizationPlanService,
} from "../services/organization-plan.service.js";
import { resolveViewerRole } from "../services/organization.service.js";
import type { AnalysisOutcome } from "../services/preview.service.js";

export const OrganizationIdParamsSchema = z.object({
  organizationId: z.uuid(),
});

export const OrganizationCampaignParamsSchema = z.object({
  organizationId: z.uuid(),
  campaignId: z.uuid(),
});

export const OrganizationCampaignLeadParamsSchema = OrganizationCampaignParamsSchema.extend({
  leadId: z.uuid(),
});

export const CampaignQuerySchema = z.object({
  campaign: z
    .uuid()
    .optional()
    .describe("The campaign that is meant. Omit it to mean the organization's first one."),
});

export const OrganizationInviteParamsSchema = z.object({
  organizationId: z.uuid(),
  inviteId: z.uuid(),
});

export const OrganizationLeadParamsSchema = z.object({
  organizationId: z.uuid(),
  leadId: z.uuid(),
});

export const OrganizationSendingConnectionParamsSchema = z.object({
  organizationId: z.uuid(),
  connectionId: z.uuid(),
});

export const OrganizationContentAccountParamsSchema = z.object({
  organizationId: z.uuid(),
  accountId: z.uuid(),
});

export const OrganizationContentPostParamsSchema = z.object({
  organizationId: z.uuid(),
  postId: z.uuid(),
});

export const OrganizationContentVersionParamsSchema = OrganizationContentPostParamsSchema.extend({
  network: ContentNetworkSchema,
});

export const OrganizationMemberParamsSchema = z.object({
  organizationId: z.uuid(),
  userId: z.string().min(1),
});

export const InviteTokenParamsSchema = z.object({
  token: z.string().min(1).max(256),
});

export const invalidRequestResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Invalid request",
} as const;

export const organizationNotFoundResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Organization not found or caller is not a member",
} as const;

export const organizationCampaignNotFoundResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Campaign or organization not found, or caller is not a member",
} as const;

export const organizationRestrictedResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "The organization has no active subscription, and the caller is not its owner",
} as const;

export const organizationLeadNotFoundResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Lead or organization not found, or caller is not a member",
} as const;

export const organizationLeadConversationNotFoundResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "Not found: the lead, the organization, one the caller is a member of, or the whole feature, " +
    "which isn't on for every user",
} as const;

export const organizationLeadSendConflictResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "Nothing was sent: the message or the address isn't the one the caller saw " +
    "(`MESSAGE_CHANGED`), or a sequence sends to the lead right now (`SEQUENCE_SENDING`)",
} as const;

export const organizationSendingNotFoundResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "Not found: the organization, one the caller is a member of, the caller's login or account, or " +
    "the whole feature, which isn't on for every user",
} as const;

export const organizationSendingUnavailableResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Huglead has no Unipile key, or Unipile doesn't answer",
} as const;

export const organizationDomainNotFoundResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "Not found: the organization, one the caller is a member of, or the whole feature, which isn't " +
    "on for every user",
} as const;

export const organizationDomainForbiddenResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "Caller is not an organization owner or admin, or a person has to check the company first " +
    "(`COMPANY_CHECK_NEEDED`)",
} as const;

export const organizationDomainUnavailableResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Domains can't be bought right now",
} as const;

export const organizationContentNotFoundResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "Not found: the organization, one the caller is a member of, the login or the account, or the " +
    "whole feature, which isn't on for every user",
} as const;

export const organizationContentUnavailableResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Huglead has no AdaptlyPost key, or AdaptlyPost doesn't answer",
} as const;

export const organizationContentPostNotFoundResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "Not found: the organization, one the caller is a member of, the story, the post or its " +
    "version, or the whole feature, which isn't on for every user",
} as const;

export const organizationContentWritingOffResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "Social posts are switched off (`CONTENT_OFF`), or no account is connected to write for " +
    "(`CONTENT_ACCOUNT_REQUIRED`)",
} as const;

export const organizationContentPostOutResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "The post is already going out (`CONTENT_ALREADY_OUT`)",
} as const;

export const organizationContentPostNotSentResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "Nothing was sent: the post is already going out (`CONTENT_ALREADY_OUT`), a version is still " +
    "being written, empty or too long (`CONTENT_NOT_READY`), social posts are switched off " +
    "(`CONTENT_OFF`), or no account is connected to post from (`CONTENT_ACCOUNT_REQUIRED`)",
} as const;

export const organizationContentWritingLimitResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "The organization had all of today's posts written (`CONTENT_WRITING_LIMIT_REACHED`) or has " +
    "used up its 30 days (`CONTENT_MONTHLY_LIMIT_REACHED`), or the caller sent too many requests",
} as const;

export const organizationSequenceNotFoundResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "Not found: the organization, one the caller is a member of, the campaign, or the whole " +
    "feature, which isn't on for every user",
} as const;

export const organizationSequenceLeadNotFoundResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "Not found: the organization, one the caller is a member of, a lead who came into the " +
    "sequence, or the whole feature, which isn't on for every user",
} as const;

export const organizationSequenceConflictResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description:
    "Somebody else changed the steps since that version (`SEQUENCE_CHANGED`); it is started and " +
    "nobody edits it (`SEQUENCE_STARTED`), or it isn't started yet (`SEQUENCE_NOT_STARTED`); " +
    "somebody still edits it (`SEQUENCE_EDITING`); leads came to a step that would move " +
    "(`SEQUENCE_STEP_PASSED`); a step has problems (`SEQUENCE_HAS_PROBLEMS`); the caller's own " +
    "accounts aren't signed in (`SEQUENCE_ACCOUNTS_NEEDED`); or it sends from the accounts of " +
    "somebody else, who alone can resume it, while the caller can start it from theirs " +
    "(`SEQUENCE_OTHER_SENDER`)",
} as const;

export const organizationUnpaidResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "The organization has no active subscription",
} as const;

export const organizationLeadLockedResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "The organization has no active subscription, and the lead is not in its preview",
} as const;

export const organizationAdminOnlyResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Caller is not an organization owner or admin",
} as const;

export const organizationOwnerOnlyResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Caller is not the organization owner",
} as const;

export const organizationProductMissingResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Organization not found, caller is not a member, or the organization has no product",
} as const;

export const organizationProductBuildingResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Profile being built (`PRODUCT_BUILDING`)",
} as const;

export function withLoggedRefusal<T extends { reason?: string; status: string }>(outcome: T): T {
  if (outcome.reason !== undefined) {
    addRequestLineFields({ refusal: outcome.reason });
  }

  return outcome;
}

export function toProductAnalysisDto(outcome: AnalysisOutcome): ProductAnalysisDto {
  withLoggedRefusal(outcome);

  return outcome.status === "started"
    ? { status: outcome.status, product: toProductDto(outcome.product) }
    : outcome;
}

export function resolveOnboardingRequired(
  organization: OrganizationWithViewerAccess,
  viewerRole: OrganizationRole,
): boolean {
  return viewerRole === "owner" && organizationNeedsOnboarding(organization);
}

export function organizationLogoUrl({ logoKey }: Pick<Organization, "logoKey">): string | null {
  return logoKey === null ? null : publicImageUrl(logoKey);
}

export function toViewerOrganizationDto(
  organization: OrganizationWithViewerAccess,
): OrganizationDto {
  const viewerRole = resolveViewerRole(organization);

  return toOrganizationDto(
    organization,
    viewerRole,
    organizationPlanService.resolveAccessState(organization),
    resolveOnboardingRequired(organization, viewerRole),
    organizationLogoUrl(organization),
  );
}
