import {
  campaignQueryParams,
  errors,
  httpStatus,
  productLimits,
  routes,
} from "@huglead/shared/constants";
import type { CampaignDto, CampaignListDto, CampaignState } from "@huglead/shared/dtos";
import * as z from "zod";
import { ApiError, getErrorMessage, type StatusMessages } from "./api-response";
import { requiredTextSchema } from "./company-profile-form";
import { defaultLeadsView, leadsHref } from "./leads-view";
import { hasTargets, storedTargeting } from "./targeting-draft";

export const IdealCustomerSchema = requiredTextSchema(
  productLimits.idealCustomer.MAX_LENGTH,
  "An empty text isn't saved. Describe who needs this most.",
);

export const CampaignNameFormSchema = z.object({
  name: requiredTextSchema(productLimits.campaignName.MAX_LENGTH, "Enter a name"),
});

export type CampaignNameForm = z.infer<typeof CampaignNameFormSchema>;

export const NewCampaignFormSchema = CampaignNameFormSchema.extend({
  idealCustomer: requiredTextSchema(
    productLimits.idealCustomer.MAX_LENGTH,
    "Describe who needs this most",
  ),
});

export type NewCampaignForm = z.infer<typeof NewCampaignFormSchema>;

interface PausedCampaignContext {
  canManage: boolean;
  isStoppedAnyway: boolean;
}

export type SuggestedSettings = "keywords" | "targets";

interface CampaignNoteContext {
  canManage: boolean;
  hasReachedLeadLimit: boolean;
  isLapsed: boolean;
  list: CampaignListDto;
  shows?: SuggestedSettings;
}

interface CampaignNote {
  text: string;
  tone: "accent" | "neutral";
}

interface CampaignChip {
  color: "accent" | "neutral" | "success";
  label: string;
}

const CAMPAIGN_ERRORS: ReadonlyMap<string, string> = new Map([
  [errors.CAMPAIGN_LIMIT_REACHED, "You can't have more campaigns. Change one you don't need."],
  [errors.CAMPAIGN_NAME_TAKEN, "Another campaign has this name"],
  [errors.PRODUCT_BUILDING, "Your company profile is being written. Try again in a minute."],
]);

const CAMPAIGN_STATUS_MESSAGES: StatusMessages = {
  [httpStatus.FORBIDDEN]: "Only owners and admins can change campaigns.",
  [httpStatus.TOO_MANY_REQUESTS]: "Wait a minute, then try again.",
};

export function requestedCampaignId(params: Pick<URLSearchParams, "get">): string | null {
  return params.get(campaignQueryParams.CAMPAIGN);
}

export function campaignHref(path: string, campaignId: string | null): string {
  return campaignId === null
    ? path
    : `${path}?${new URLSearchParams({ [campaignQueryParams.CAMPAIGN]: campaignId }).toString()}`;
}

export function leadInSequenceHref(
  organizationSlug: string,
  campaignId: string,
  leadId: string,
): string {
  const params = new URLSearchParams({
    [campaignQueryParams.CAMPAIGN]: campaignId,
    [campaignQueryParams.LEAD]: leadId,
  });

  return `${routes.organizationSequence(organizationSlug)}?${params.toString()}`;
}

export function chosenCampaign(
  campaigns: readonly CampaignDto[],
  requestedId: string | null,
): CampaignDto | null {
  return campaigns.find(({ id }) => id === requestedId) ?? campaigns[0] ?? null;
}

export function keptCampaignId(
  campaigns: readonly CampaignDto[] | undefined,
  requestedId: string | null,
): string | null {
  if (campaigns === undefined) {
    return requestedId;
  }

  return campaigns.length > 1 && campaigns.some(({ id }) => id === requestedId)
    ? requestedId
    : null;
}

export function withCampaign(
  list: CampaignListDto,
  campaignId: string,
  change: (campaign: CampaignDto) => CampaignDto,
): CampaignListDto {
  return {
    ...list,
    campaigns: list.campaigns.map((campaign) =>
      campaign.id === campaignId ? change(campaign) : campaign,
    ),
  };
}

export function withNewCampaign(list: CampaignListDto, campaign: CampaignDto): CampaignListDto {
  const others = list.campaigns.filter(({ id }) => id !== campaign.id);
  return { ...list, campaigns: [...others, campaign] };
}

function pathId({ campaigns }: CampaignListDto, { id }: CampaignDto): string | null {
  return campaigns.length > 1 ? id : null;
}

export function campaignGoalsHref(
  organizationSlug: string,
  list: CampaignListDto,
  campaign: CampaignDto,
): string {
  return campaignHref(routes.organizationGoals(organizationSlug), pathId(list, campaign));
}

export function campaignSequenceHref(
  organizationSlug: string,
  list: CampaignListDto,
  campaign: CampaignDto,
): string {
  return campaignHref(routes.organizationSequence(organizationSlug), pathId(list, campaign));
}

export function campaignLeadsHref(
  organizationSlug: string,
  list: CampaignListDto,
  campaign: CampaignDto,
): string {
  const id = pathId(list, campaign);
  return leadsHref(organizationSlug, { ...defaultLeadsView, campaigns: id === null ? [] : [id] });
}

export function campaignLeadsText({ leadCount }: Pick<CampaignDto, "leadCount">): string {
  return `${leadCount.toLocaleString("en-US")} ${leadCount === 1 ? "lead" : "leads"}`;
}

function activeCount({ campaigns }: CampaignListDto): number {
  return campaigns.filter(({ state }) => state !== "paused").length;
}

export function activeCampaignsText(list: CampaignListDto): string {
  const { activeLimit } = list;
  const active = activeCount(list);

  if (activeLimit === null) {
    return `${String(active)} active`;
  }

  return active > activeLimit
    ? `${String(active)} active, limit ${String(activeLimit)}`
    : `${String(active)} of ${String(activeLimit)} active`;
}

export function campaignChip(state: CampaignState, isSearchStopped: boolean): CampaignChip {
  switch (state) {
    case "active":
      return { color: "success", label: "Active" };
    case "paused":
      return { color: "neutral", label: "Paused" };
    case "starting":
      return isSearchStopped
        ? { color: "neutral", label: "Waiting" }
        : { color: "accent", label: "Starting" };
  }
}

export function isNameTaken(error: unknown): boolean {
  return error instanceof ApiError && error.message === errors.CAMPAIGN_NAME_TAKEN;
}

export function campaignErrorText(
  error: unknown,
  fallback: string,
  activeLimit: number | null = null,
): string {
  if (!(error instanceof ApiError)) {
    return getErrorMessage(error, fallback);
  }

  if (error.message === errors.ACTIVE_CAMPAIGN_LIMIT_REACHED) {
    return activeLimit === null
      ? "No more campaigns can be active. Pause one first."
      : `${String(activeLimit)} campaigns can be active at a time. Pause one first.`;
  }

  return (
    CAMPAIGN_ERRORS.get(error.message) ?? getErrorMessage(error, fallback, CAMPAIGN_STATUS_MESSAGES)
  );
}

export function pausedCampaignText({ canManage, isStoppedAnyway }: PausedCampaignContext): string {
  if (!canManage) {
    return "This campaign is paused.";
  }

  return isStoppedAnyway
    ? "This campaign is also paused. Changes wait until you resume it."
    : "This campaign is paused. Changes are saved and used when you resume it.";
}

function heldByLimitText(list: CampaignListDto): string | null {
  const { activeLimit } = list;
  const active = activeCount(list);

  if (activeLimit === null || active < activeLimit) {
    return null;
  }

  return active === activeLimit
    ? `This campaign is paused, because ${String(activeLimit)} are already active. Pause one of them in Campaigns, then resume this one.`
    : `This campaign is paused, because only ${String(activeLimit)} can be active at a time. Pause others in Campaigns, then resume this one.`;
}

function pausedNote(
  { isPausedByLimit }: CampaignDto,
  { canManage, hasReachedLeadLimit, isLapsed, list }: CampaignNoteContext,
): CampaignNote {
  const text = isPausedByLimit && canManage && !isLapsed ? heldByLimitText(list) : null;

  return {
    text:
      text ?? pausedCampaignText({ canManage, isStoppedAnyway: isLapsed || hasReachedLeadLimit }),
    tone: "neutral",
  };
}

function startingNote(
  campaign: CampaignDto,
  { canManage, hasReachedLeadLimit, isLapsed, list, shows }: CampaignNoteContext,
): CampaignNote | null {
  const isFilled = {
    keywords: campaign.keywords.length > 0,
    targets: hasTargets(storedTargeting(campaign)),
  };
  const canAskForTargets = shows === "targets" && canManage && !isFilled.targets;

  if (isLapsed || canAskForTargets || list.campaigns.length < 2) {
    return null;
  }

  const isSuggested = shows !== undefined && isFilled[shows] && campaign.version === 0;
  const start = hasReachedLeadLimit
    ? "The search starts once Huglead can look for new leads again."
    : `The search starts about two minutes after ${canManage ? "your" : "the"} last change.`;

  return {
    text: isSuggested ? `Huglead chose these from your profile. ${start}` : start,
    tone: "accent",
  };
}

export function campaignNote(
  campaign: CampaignDto,
  context: CampaignNoteContext,
): CampaignNote | null {
  switch (campaign.state) {
    case "active":
      return null;
    case "paused":
      return pausedNote(campaign, context);
    case "starting":
      return startingNote(campaign, context);
  }
}
