import {
  type BuyerSearch,
  type CampaignProduct,
  CampaignStatus,
  type LeadStatus,
  repositories,
  type SignalSource,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { engineConstants } from "../constants.js";
import { leadsFound } from "../leads-found.js";
import { BUYER_SOURCES } from "../profile/searches.js";
import { sourceNames } from "../source-names.js";
import { needsStart } from "../targeting/was-started.js";

interface FewLeadsInput {
  campaigns: readonly CampaignProduct[];
  counts: Record<LeadStatus, number>;
  organizationId: string;
}

interface FewLeads {
  isOnlyStarting: boolean;
  step: string;
}

const LOOK_BACK_DAYS = engineConstants.signalMaxAgeMs / time.ONE_DAY;
const START_MINUTES = engineConstants.targetingChanges.longestWaitMs / time.ONE_MINUTE;
const OFFER = "offer to add competitors or the words their customers use with update_tracking";

function listNames(sources: readonly SignalSource[], type: Intl.ListFormatOptions["type"]): string {
  return new Intl.ListFormat("en-GB", { type }).format(
    sources.map((source) => sourceNames[source]),
  );
}

function isSearched(source: SignalSource, searches: readonly BuyerSearch[]): boolean {
  const states = searches.flatMap((search) => (search.source === source ? [search.progress] : []));
  return states.includes("finished") && !states.includes("grading");
}

function stillTrying(unfinished: readonly SignalSource[]): string {
  return `the searches on ${listNames(unfinished, "conjunction")} have not finished yet and that Huglead keeps trying`;
}

async function describeStart(
  campaigns: readonly CampaignProduct[],
  searches: readonly BuyerSearch[],
): Promise<string | null> {
  const unwatched = campaigns.filter(
    ({ campaignId, rows }) =>
      rows.campaign.status === CampaignStatus.active &&
      !searches.some((search) => search.campaignId === campaignId),
  );
  const names = await Promise.all(
    unwatched.map(async (campaign) =>
      (await needsStart(campaign)) ? [`"${campaign.rows.campaign.name}"`] : [],
    ),
  );
  const starting = names.flat();

  if (starting.length === 0) {
    return null;
  }

  const search =
    campaigns.length === 1
      ? "the search"
      : `the search of ${new Intl.ListFormat("en-GB").format(starting)}`;

  return `Tell the founder that ${search} is still being set up. It normally starts within ${String(START_MINUTES)} minutes of the last change, and Huglead tries again by itself when that fails. Call list_leads again in ${String(START_MINUTES)} minutes.`;
}

function describeSearches(
  searches: readonly BuyerSearch[],
  counts: FewLeadsInput["counts"],
): string {
  const watched = BUYER_SOURCES.filter((source) =>
    searches.some((search) => search.source === source),
  );
  const searched = watched.filter((source) => isSearched(source, searches));
  const unfinished = watched.filter((source) => !searched.includes(source));
  const people = leadsFound(counts);

  if (watched.length === 0) {
    return `Tell the founder that no phrase is watched on Reddit, X or LinkedIn right now, and ${OFFER}.`;
  }

  if (people > 0) {
    const found = `Huglead found ${String(people)} ${people === 1 ? "person" : "people"} so far`;

    return unfinished.length > 0
      ? `Tell the founder that ${found}, that ${stillTrying(unfinished)}.`
      : `Tell the founder that ${found}, that few people may be asking for this in public right now, and that it keeps searching, and ${OFFER}.`;
  }

  if (searched.length === 0) {
    return `Tell the founder that ${stillTrying(unfinished)}, and call list_leads again in a few hours.`;
  }

  const nobody = counts.rejected + counts.hidden > 0 ? "nobody else" : "nobody";

  return `Tell the founder that ${nobody} was found asking for this on ${listNames(searched, "disjunction")} in the last ${String(LOOK_BACK_DAYS)} days and that Huglead keeps searching, and ${OFFER}.`;
}

export async function describeFewLeads({
  campaigns,
  counts,
  organizationId,
}: FewLeadsInput): Promise<FewLeads> {
  const ids = new Set(campaigns.map(({ campaignId }) => campaignId));
  const searches = (await repositories.productQuery.listBuyerSearches(organizationId)).filter(
    ({ campaignId }) => ids.has(campaignId),
  );
  const startStep = await describeStart(campaigns, searches);

  if (startStep !== null && searches.length === 0) {
    return { isOnlyStarting: true, step: startStep };
  }

  const step = describeSearches(searches, counts);
  return { isOnlyStarting: false, step: startStep === null ? step : `${step} ${startStep}` };
}
