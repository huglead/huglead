import {
  type CampaignProduct,
  CampaignStatus,
  foundLeadStatuses,
  type Product,
  type ProductQueryWithQuery,
  repositories,
} from "@huglead/db";
import { unchosenTrackedEvents } from "@huglead/shared/constants";
import type { OwnAccountName, SetupIssue } from "@huglead/shared/dtos";
import * as z from "zod";
import {
  findFirstCampaignProduct,
  firstCampaignOf,
  listCampaignsOfOrganization,
} from "../campaign-product.js";
import { leadLimitStep } from "../lead-limit.js";
import { setupIssueOf } from "../preview/setup-failure.js";
import { rowVersionOf } from "../row-version.js";
import { ToolError, type ToolResult } from "../tools/define-tool.js";
import { profileConstants } from "./constants.js";
import { keywordsWithoutRoom } from "./keyword-room.js";
import { profileVersionOf } from "./profile-version.js";
import {
  competitorKey,
  isBuyerSearch,
  isChosenKeyword,
  liveOf,
  watchedCompetitor,
} from "./searches.js";

export const productIdSchema = z
  .string()
  .optional()
  .describe(
    "The product_id from an earlier answer. An organization has one product, so leave it out.",
  );

export const campaignIdSchema = z
  .string()
  .optional()
  .describe(
    "The campaign_id from an earlier answer. Leave it out while the organization has one campaign.",
  );

interface ProductChoice {
  campaigns: readonly CampaignProduct[];
  isOpen: boolean;
  product: CampaignProduct;
}

export interface CampaignChoice extends ProductChoice {
  first: CampaignProduct;
}

export interface NamedRecords {
  campaign_id?: string;
  product_id?: string;
}

export const NO_PRODUCT = {
  status: "no_product",
  next_step: "Ask the founder for the website of their product, then call set_product with it.",
} as const;

const COULD_NOT_READ =
  "Huglead could not read the website: it may be offline or block visitors. Say so to the founder.";
const KNOWS_TOO_LITTLE = "Huglead does not know enough about the product yet.";

export const SETUP_DELAYED_STEP =
  "Tell the founder that setup is taking longer than it should, that the problem is on Huglead's side and not with their details, and that it goes on by itself. Do not ask for a description. Check again in an hour.";

function askForDescription({ name, url }: Product): string {
  return url === null
    ? `Ask the founder for the website of the product "${name}", then call set_product with it. If there is none, ask what the product does, who it is for and what people use today, then call set_product with only that description.`
    : `Ask the founder what ${url} sells and to whom, then call set_product with the same website and that description.`;
}

function whyDescribe(issue: SetupIssue | null): string {
  return issue === "unreadable_website" ? COULD_NOT_READ : KNOWS_TOO_LITTLE;
}

export function askWithReason(product: Product, issue: SetupIssue | null): string {
  return `${whyDescribe(issue)} ${askForDescription(product)}`;
}

export function companyOf(product: CampaignProduct) {
  return {
    name: product.name,
    industry: product.industry,
    description: product.description,
    key_features: product.keyFeatures,
    social_proof: product.socialProof,
    pain_points: product.painPoints,
    campaign_goal: product.campaignGoal,
    tone: product.tone,
  };
}

export function targetingOf(product: CampaignProduct) {
  return {
    offer: product.offer,
    ideal_customer: product.icp,
    target_titles: product.targetTitles,
    target_industries: product.targetIndustries,
    target_locations: product.targetLocations,
    target_company_types: product.targetCompanyTypes,
    target_company_sizes: product.targetCompanySizes,
    exclusions: product.exclusions,
    tracked_events: product.trackedEvents ?? unchosenTrackedEvents,
    keywords: product.keywords,
    competitors: product.competitors.map(({ domain, linkedinUrl, name, xHandle }) => ({
      name,
      domain,
      linkedin_url: linkedinUrl,
      x_handle: xHandle,
    })),
  };
}

export function profileOf(product: CampaignProduct) {
  const { competitors, exclusions, ideal_customer, offer } = targetingOf(product);
  const { name, pain_points } = companyOf(product);

  return {
    name,
    offer,
    ideal_customer,
    pain_points,
    exclusions,
    voice: product.voice,
    competitors,
  };
}

export function sharedProfileOf(product: CampaignProduct) {
  const {
    campaign_goal: _campaignGoal,
    pain_points: _painPoints,
    tone: _tone,
    ...company
  } = companyOf(product);
  const { competitors, offer } = targetingOf(product);
  return { ...company, offer, competitors };
}

export function campaignProfileOf(product: CampaignProduct) {
  const { competitors: _competitors, offer: _offer, ...targets } = targetingOf(product);
  const { campaign_goal, pain_points, tone } = companyOf(product);
  return { ...targets, campaign_goal, pain_points, tone, voice: product.voice };
}

export function wholeProfileOf(product: CampaignProduct) {
  return { ...companyOf(product), voice: product.voice, ...targetingOf(product) };
}

const accountFields = {
  companyLinkedinUrl: "company_linkedin_url",
  companyXHandle: "company_x_handle",
  personalLinkedinUrl: "personal_linkedin_url",
  personalXHandle: "personal_x_handle",
} as const satisfies Record<OwnAccountName, string>;

function ownAccountsOf({ ownAccounts: { confirmed, ...accounts } }: CampaignProduct) {
  return {
    company_linkedin_url: accounts.companyLinkedinUrl,
    company_x_handle: accounts.companyXHandle,
    personal_linkedin_url: accounts.personalLinkedinUrl,
    personal_x_handle: accounts.personalXHandle,
    confirmed: confirmed.map((name) => accountFields[name]),
  };
}

export const FOUND_ACCOUNTS =
  "An account in own_accounts that is not in its confirmed list was only found, and is not read until the founder says yes to it: ask, and save it with update_product only then.";

export const COMPETITORS_NOT_WATCHED =
  "A competitor without a linkedin_url is not watched on LinkedIn, and one without an x_handle is not watched on X: ask the founder for its page or account, and never guess it.";

export const NOT_WATCHED = `When keywords_without_room is not empty, tell the founder which keywords are not searched for on which source, and that removing another keyword or watched phrase there makes room. ${COMPETITORS_NOT_WATCHED}`;

const LEADS_COME = "The first leads come through list_leads.";

function leadsByCompetitor(live: readonly ProductQueryWithQuery[]): Map<string, number> {
  const leads = new Map<string, number>();

  for (const search of live) {
    const key = watchedCompetitor(search);

    if (key !== null) {
      leads.set(key, (leads.get(key) ?? 0) + search.leadCount);
    }
  }

  return leads;
}

function watchedCompetitors({ competitors }: CampaignProduct, leads: ReadonlyMap<string, number>) {
  return competitors.map((competitor) => {
    const found = leads.get(competitorKey(competitor));

    return {
      name: competitor.name,
      domain: competitor.domain,
      leads_found: found ?? 0,
      watched: found !== undefined,
    };
  });
}

async function watchedBy(product: CampaignProduct, before: CampaignProduct) {
  const { campaignId } = product;
  const subscriptions = (await repositories.productQuery.listByCampaignId(campaignId)).filter(
    ({ query }) =>
      !isBuyerSearch(query) || !isChosenKeyword(before, query) || isChosenKeyword(product, query),
  );
  const live = liveOf(subscriptions);

  return {
    keywords_without_room: await keywordsWithoutRoom(product, subscriptions),
    phrases: live.flatMap(({ leadCount, query: { kind, source, spec } }) =>
      spec.type === "phrase" ? [{ phrase: spec.phrase, source, kind, leads_found: leadCount }] : [],
    ),
    competitors: watchedCompetitors(product, leadsByCompetitor(live)),
  };
}

function isPausedCampaign({ rows: { campaign, product } }: CampaignProduct): boolean {
  return product.status === "ready" && campaign.status === CampaignStatus.paused;
}

function resumeStep(meant: readonly CampaignProduct[]): string | null {
  return meant.every(isPausedCampaign)
    ? `Tell the founder that no new leads arrive until ${meant.length > 1 ? "a campaign" : "the campaign"} is resumed with update_campaign.`
    : null;
}

export function meantCampaigns({
  campaigns,
  isOpen,
  product,
}: ProductChoice): readonly CampaignProduct[] {
  return isOpen ? campaigns : [product];
}

export function pausedStepOf(choice: ProductChoice): string | null {
  return resumeStep(meantCampaigns(choice));
}

async function productAnswer(
  product: CampaignProduct,
  before: CampaignProduct,
): Promise<ToolResult> {
  const { id: product_id, status, url: website } = product;
  const [issue, limitStep] = await Promise.all([
    setupIssueOf(product),
    leadLimitStep(product.organizationId),
  ]);
  const pausedStep = resumeStep([product]);

  if (limitStep !== null && (status === "building" || status === "needs_description")) {
    return { status, product_id, website, next_step: limitStep };
  }

  if (issue === "delayed") {
    return { status: issue, product_id, next_step: SETUP_DELAYED_STEP };
  }

  switch (status) {
    case "building":
      return {
        status: "working",
        product_id,
        check_again_in_seconds: profileConstants.checkAgainSeconds,
        next_step:
          "Tell the founder that writing the profile takes a minute or two, then call get_product.",
      };
    case "needs_description":
      return {
        status,
        product_id,
        website,
        next_step:
          website === null
            ? askWithReason(product, issue)
            : `${whyDescribe(issue)} Ask the founder for two or three sentences: what the product does, who it is for and what people use today. Then call set_product with the same website and that text as the description.`,
      };
    case "ready":
      return {
        status,
        product_id,
        website,
        version: profileVersionOf(product),
        profile: wholeProfileOf(product),
        own_accounts: ownAccountsOf(product),
        watching: await watchedBy(product, before),
        next_step: `Show the founder the profile and what is watched, and ask what to correct, with update_product or update_tracking. ${NOT_WATCHED} ${FOUND_ACCOUNTS} ${limitStep ?? LEADS_COME}`,
      };
    case "paused":
      return {
        status,
        product_id,
        website,
        version: profileVersionOf(product),
        profile: wholeProfileOf(product),
        ...(pausedStep === null ? {} : { own_accounts: ownAccountsOf(product) }),
        watching: await watchedBy(product, before),
        next_step:
          pausedStep === null
            ? "Tell the founder that no new leads arrive while the product is paused."
            : (limitStep ?? pausedStep),
      };
  }
}

export function describeCampaign({ rows: { campaign } }: CampaignProduct) {
  const { icp, id, name, status } = campaign;
  return { campaign_id: id, name, status, ideal_customer: icp };
}

export function chosenCampaignOf({ campaigns, isOpen, product }: ProductChoice) {
  const { id, name } = product.rows.campaign;
  return isOpen || campaigns.length < 2 ? {} : { campaign: { campaign_id: id, name } };
}

async function companyAnswer(choice: ProductChoice): Promise<ToolResult> {
  const { campaigns, product } = choice;
  const { id: product_id, organizationId, rows, url: website } = product;
  const [limitStep, leadCounts, competitorLeads] = await Promise.all([
    leadLimitStep(organizationId),
    repositories.lead.countByCampaign({ organizationId, statuses: foundLeadStatuses }),
    repositories.productQuery.countLeadsByCompetitor(organizationId),
  ]);

  return {
    status: rows.product.status,
    product_id,
    website,
    version: rowVersionOf(rows.product),
    profile: sharedProfileOf(product),
    own_accounts: ownAccountsOf(product),
    watching: { competitors: watchedCompetitors(product, competitorLeads) },
    campaigns: campaigns.map((campaign) => ({
      ...describeCampaign(campaign),
      leads_found: leadCounts.get(campaign.campaignId) ?? 0,
    })),
    next_step: `Show the founder the profile, which all campaigns share, and the campaigns, each for one kind of customer. Ask what to correct, with update_product or update_tracking. Call get_product with a campaign_id to see one campaign with its targets, pain points, tone and phrases. ${COMPETITORS_NOT_WATCHED} ${FOUND_ACCOUNTS} ${limitStep ?? pausedStepOf(choice) ?? LEADS_COME}`,
  };
}

export async function describeProduct(
  choice: ProductChoice,
  before: CampaignProduct = choice.product,
): Promise<ToolResult> {
  const { campaigns, isOpen, product } = choice;

  if (campaigns.length < 2 || product.rows.product.status !== "ready") {
    return productAnswer(product, before);
  }

  if (isOpen) {
    return companyAnswer(choice);
  }

  return { ...(await productAnswer(product, before)), ...chosenCampaignOf(choice) };
}

export function askWhichCampaign({ campaigns }: Pick<CampaignChoice, "campaigns">): ToolResult {
  return {
    status: "which_campaign",
    campaigns: campaigns.map(describeCampaign),
    next_step:
      "Nothing was changed, because this is about one campaign and the organization has several, each for one kind of customer. Ask the founder which one they mean, then make the whole call again with its campaign_id.",
  };
}

export function campaignNotFound(): ToolError {
  return new ToolError(
    "not_found",
    "There is no campaign with this campaign_id. Call get_product without one to see the campaigns.",
  );
}

export function productNotFound(): ToolError {
  return new ToolError(
    "not_found",
    "There is no product with this product_id. Call get_product without one to see the product.",
  );
}

export async function findOrganizationProduct(
  organizationId: string,
  productId: string,
): Promise<CampaignProduct> {
  const product = await findFirstCampaignProduct(organizationId);

  if (product?.id !== productId) {
    throw productNotFound();
  }

  return product;
}

export async function chooseCampaign(
  organizationId: string,
  { campaign_id: campaignId, product_id: productId }: NamedRecords,
): Promise<CampaignChoice | null> {
  const campaigns = await listCampaignsOfOrganization(organizationId);
  const first = firstCampaignOf(campaigns);

  if (productId !== undefined && productId !== first?.id) {
    throw productNotFound();
  }

  const named = campaigns.find((campaign) => campaign.campaignId === campaignId);

  if (campaignId !== undefined && named === undefined) {
    throw campaignNotFound();
  }

  return first === null
    ? null
    : {
        campaigns,
        first,
        isOpen: named === undefined && campaigns.length > 1,
        product: named ?? first,
      };
}

export async function answerForProduct(
  organizationId: string,
  named: NamedRecords,
  answer: (choice: CampaignChoice) => Promise<ToolResult>,
): Promise<ToolResult> {
  const choice = await chooseCampaign(organizationId, named);
  return choice === null ? NO_PRODUCT : answer(choice);
}

export async function changeProduct(
  organizationId: string,
  named: NamedRecords,
  change: (choice: CampaignChoice) => Promise<ToolResult>,
): Promise<ToolResult> {
  return answerForProduct(organizationId, named, async (choice) =>
    choice.product.rows.product.status === "ready" ? change(choice) : describeProduct(choice),
  );
}
