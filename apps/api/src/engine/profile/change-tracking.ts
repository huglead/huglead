import {
  type CampaignProduct,
  productOfCampaign,
  type ProductQueryWithQuery,
  repositories,
  type SignalSource,
} from "@huglead/db";
import { productLimits } from "@huglead/shared/constants";
import { campaignIdsOf, findCampaignProduct, updateCampaignProduct } from "../campaign-product.js";
import { competitorDomain, isSameSearch, queryFingerprint } from "../fingerprint.js";
import { settleEvents } from "../owed-events.js";
import { reportFailure } from "../report-failure.js";
import { signalSources, type SignalSources } from "../sources/registry.js";
import { subscribeProduct } from "../subscriptions.js";
import {
  holdOtherCampaigns,
  holdTargetingChange,
  sendTargetingChange,
} from "../targeting/send-change.js";
import { wasStarted } from "../targeting/was-started.js";
import { cleanUntrustedText } from "../untrusted-text.js";
import { coveredEvents } from "./buying-events.js";
import { lookUpCompetitorPages, publicCompetitorDomain } from "./competitors.js";
import { profileConstants } from "./constants.js";
import { findOrganizationProduct } from "./organization-product.js";
import {
  hasTerms,
  phraseRoomOn,
  type PhraseRoomOptions,
  searchablePhrases,
  type WantedPhrase,
} from "./phrase-room.js";
import { phraseKey, storedPhrase } from "./search-phrase.js";
import {
  BUYER_KINDS,
  BUYER_SOURCES,
  type BuyerSource,
  competitorKey,
  competitorSearches,
  liveOf,
  watchedCompetitor,
} from "./searches.js";

type Competitor = CampaignProduct["competitors"][number];

type SkipReason =
  | "limit_reached"
  | "linkedin_page_not_found"
  | "not_a_phrase"
  | "not_a_website"
  | "not_tracked"
  | "own_website"
  | "website_not_found";

export interface SkippedItem {
  item: string;
  reason: SkipReason;
  source?: SignalSource;
}

type PhraseChange = Pick<TrackingChange, "addPhrases" | "removePhrases">;

export interface TrackingChange {
  addCompetitors: readonly string[];
  addPhrases: readonly string[];
  removeCompetitors: readonly string[];
  removePhrases: readonly string[];
}

interface ChangedProduct {
  product: CampaignProduct;
  skipped: SkippedItem[];
}

interface FoundCompetitor {
  found: Competitor | SkipReason;
  item: string;
}

interface CompetitorChange {
  competitors: Competitor[] | null;
}

interface KeywordChange {
  keywords: string[];
  skipped: SkippedItem[];
}

interface CompetitorAddition extends CompetitorChange {
  added: Competitor[];
  refused: SkippedItem[];
}

interface StoredChange<T> {
  change: T;
  product: CampaignProduct;
}

interface PhraseOptions extends PhraseRoomOptions {
  sources: SignalSources;
}

const SAME_TERMS_LIMIT = 500;
const STORE_TRIES = 10;

const { trackingLimits } = profileConstants;

async function dropSearches(
  { campaignId }: CampaignProduct,
  searches: Iterable<ProductQueryWithQuery>,
): Promise<void> {
  const now = new Date();

  await Promise.all(
    Array.from(searches, ({ queryId }) =>
      repositories.productQuery.drop({ campaignId, now, queryId }),
    ),
  );
}

async function settleStoppedEvents(
  product: CampaignProduct,
  stopped: Iterable<ProductQueryWithQuery>,
): Promise<void> {
  const events = Array.from(stopped).flatMap(({ query }) => coveredEvents(query));

  if (events.length > 0) {
    await reportFailure(
      "engine_owed_events",
      async () => settleEvents(product.campaignId, events),
      { ...campaignIdsOf(product) },
    );
  }
}

async function removePhrases(
  product: CampaignProduct,
  items: readonly string[],
  live: readonly ProductQueryWithQuery[],
): Promise<SkippedItem[]> {
  const skipped: SkippedItem[] = [];
  const removed = new Set<ProductQueryWithQuery>();

  for (const item of items) {
    const key = phraseKey(storedPhrase(item) ?? "");
    const searches = live.filter(({ query }) => hasTerms(query, key));

    if (searches.length === 0) {
      skipped.push({ item, reason: "not_tracked" });
    }

    for (const search of searches) {
      removed.add(search);
    }
  }

  await dropSearches(product, removed);
  await settleStoppedEvents(product, removed);
  return skipped;
}

function competitorNamed(
  competitors: readonly Competitor[],
  websiteOrName: string,
): Competitor | undefined {
  const website = competitorDomain(websiteOrName);
  const wanted = cleanUntrustedText(websiteOrName, productLimits.name.MAX_LENGTH).toLowerCase();

  return (
    competitors.find(({ domain }) => domain !== null && domain === website) ??
    competitors.find(({ name }) => name.toLowerCase() === wanted)
  );
}

async function storeCompetitors<T extends CompetitorChange>(
  product: CampaignProduct,
  changeOf: (known: readonly Competitor[]) => T,
): Promise<StoredChange<T>> {
  let current = product;

  for (let attempt = 0; attempt < STORE_TRIES; attempt += 1) {
    const change = changeOf(current.competitors);
    const { competitors } = change;

    if (competitors === null) {
      return { change, product: current };
    }

    await holdOtherCampaigns(current, { competitors });
    const stored = await updateCampaignProduct(current, { competitors });

    if (stored !== null) {
      await holdOtherCampaigns(current, { competitors });
      return { change, product: stored };
    }

    current = await findOrganizationProduct(product.organizationId, product.id);
  }

  throw new Error(`The competitors of product ${product.id} kept changing`);
}

async function removeCompetitors(
  product: CampaignProduct,
  items: readonly string[],
  live: readonly ProductQueryWithQuery[],
): Promise<ChangedProduct> {
  const skipped: SkippedItem[] = [];
  const removed = new Set<string | null>();

  for (const item of items) {
    const competitor = competitorNamed(product.competitors, item);

    if (competitor === undefined) {
      skipped.push({ item, reason: "not_tracked" });
    } else {
      removed.add(competitorKey(competitor));
    }
  }

  if (removed.size === 0) {
    return { product, skipped };
  }

  await dropSearches(
    product,
    live.filter((search) => removed.has(watchedCompetitor(search))),
  );
  const { product: stored } = await storeCompetitors(product, (known) => ({
    competitors: known.filter((competitor) => !removed.has(competitorKey(competitor))),
  }));

  return { product: stored, skipped };
}

async function addPhrasesOn(
  source: BuyerSource,
  product: CampaignProduct,
  phrases: readonly WantedPhrase[],
  subscriptions: readonly ProductQueryWithQuery[],
  options: PhraseOptions,
): Promise<SkippedItem[]> {
  const own = subscriptions.filter(({ query }) => query.source === source);
  const { fitting, refused } = phraseRoomOn(source, phrases, own, options);
  const active = await repositories.signalQuery.listActiveByTerms({
    source,
    terms: fitting.flatMap(({ phrase }) =>
      BUYER_KINDS.map((kind) =>
        queryFingerprint({ source, kind, spec: { type: "phrase", phrase } }),
      ),
    ),
    limit: SAME_TERMS_LIMIT,
  });
  const reusable = [...active, ...own.map(({ query }) => query)];

  for (const { key, phrase } of fitting) {
    const kind = reusable.find((query) => hasTerms(query, key))?.kind ?? "asking";
    await subscribeProduct(
      { product, source, kind, spec: { type: "phrase", phrase }, origin: "keyword" },
      new Date(),
      options.sources,
    );
  }

  return refused.map(({ item }) => ({ item, source, reason: "limit_reached" }));
}

export async function addPhrases(
  product: CampaignProduct,
  items: readonly string[],
  subscriptions: readonly ProductQueryWithQuery[],
  options: PhraseOptions = { limits: trackingLimits, sources: signalSources },
): Promise<SkippedItem[]> {
  const { phrases, refused } = searchablePhrases(items);
  const skipped = await Promise.all(
    BUYER_SOURCES.map((source) => addPhrasesOn(source, product, phrases, subscriptions, options)),
  );

  return [...refused.map((item) => ({ item, reason: "not_a_phrase" as const })), ...skipped.flat()];
}

function isSamePhrase(left: string, right: string): boolean {
  const [leftKey, rightKey] = [left, right].map((text) => phraseKey(storedPhrase(text) ?? ""));
  return leftKey !== "" && leftKey === rightKey;
}

function withPhrases(
  known: readonly string[],
  { addPhrases: added, removePhrases: removed }: PhraseChange,
): KeywordChange {
  const { ITEM_MAX_LENGTH, MAX_ITEMS } = productLimits.keywords;
  const { phrases, refused } = searchablePhrases(added);
  const kept = known.filter((keyword) => !removed.some((item) => isSamePhrase(item, keyword)));
  const missing = phrases.filter(
    ({ item }) => !kept.some((keyword) => isSamePhrase(item, keyword)),
  );
  const short = missing.filter(({ phrase }) => phrase.length <= ITEM_MAX_LENGTH);
  const long = missing.filter(({ phrase }) => phrase.length > ITEM_MAX_LENGTH);
  const room = Math.max(MAX_ITEMS - kept.length, 0);
  const skip = (items: readonly string[], reason: SkipReason): SkippedItem[] =>
    items.map((item) => ({ item, reason }));

  return {
    keywords: [...kept, ...short.slice(0, room).map(({ phrase }) => phrase)],
    skipped: [
      ...skip(
        removed.filter((item) => !known.some((keyword) => isSamePhrase(item, keyword))),
        "not_tracked",
      ),
      ...skip([...refused, ...long.map(({ item }) => item)], "not_a_phrase"),
      ...skip(
        short.slice(room).map(({ item }) => item),
        "limit_reached",
      ),
    ],
  };
}

async function changeKeywords(
  campaign: CampaignProduct,
  change: PhraseChange,
): Promise<ChangedProduct> {
  const { campaignId, id: productId } = campaign;
  let current: CampaignProduct | null = campaign;

  for (let attempt = 0; attempt < STORE_TRIES && current !== null; attempt += 1) {
    const { keywords, skipped } = withPhrases(current.keywords, change);

    if (keywords.join("\n") === current.keywords.join("\n")) {
      return { product: current, skipped };
    }

    await holdTargetingChange(current, { keywords });
    const stored = await updateCampaignProduct(current, { keywords });

    if (stored !== null) {
      await sendTargetingChange(current, stored);
      return { product: stored, skipped };
    }

    current = await findCampaignProduct(productId, campaignId);
  }

  throw new Error(`The keywords of campaign ${campaignId} kept changing`);
}

async function findCompetitor(
  { competitors, id: productId }: CampaignProduct,
  domain: string,
): Promise<Competitor | SkipReason> {
  const known = competitors.find((competitor) => competitorKey(competitor) === domain);

  if (known !== undefined && known.linkedinUrl !== null && known.xHandle !== null) {
    return known;
  }

  if (known === undefined && competitors.length >= trackingLimits.competitor) {
    return "limit_reached";
  }

  const pages = await lookUpCompetitorPages(domain, productId);

  if (pages === null) {
    return known ?? "website_not_found";
  }

  return { ...pages, domain, name: known?.name ?? pages.name ?? domain };
}

function withKnown(found: Competitor, known: Competitor | undefined): Competitor {
  if (known === undefined) {
    return found;
  }

  return {
    name: known.name,
    domain: competitorKey(known) === found.domain ? found.domain : known.domain,
    linkedinUrl: known.linkedinUrl ?? found.linkedinUrl,
    logoUrl: known.logoUrl ?? found.logoUrl,
    xHandle: known.xHandle ?? found.xHandle,
  };
}

function indexOfKnown(competitors: readonly Competitor[], found: Competitor): number {
  const { linkedinUrl } = found;
  const key = competitorKey(found);
  const byPage = competitors.findIndex(
    (competitor) => linkedinUrl !== null && competitor.linkedinUrl === linkedinUrl,
  );

  return byPage === -1
    ? competitors.findIndex((competitor) => competitorKey(competitor) === key)
    : byPage;
}

function withFound(
  known: readonly Competitor[],
  results: readonly FoundCompetitor[],
): CompetitorAddition {
  const competitors = [...known];
  const added: Competitor[] = [];
  const refused: SkippedItem[] = [];

  for (const { found, item } of results) {
    if (typeof found === "string") {
      refused.push({ item, reason: found });
      continue;
    }

    const index = indexOfKnown(competitors, found);

    if (index === -1 && competitors.length >= trackingLimits.competitor) {
      refused.push({ item, reason: "limit_reached" });
    } else {
      const competitor = withKnown(found, competitors[index]);
      competitors.splice(index === -1 ? competitors.length : index, 1, competitor);
      added.push(competitor);

      if (competitor.linkedinUrl === null) {
        refused.push({ item, reason: "linkedin_page_not_found" });
      }
    }
  }

  return { added, competitors: added.length === 0 ? null : competitors, refused };
}

async function addCompetitors(
  product: CampaignProduct,
  items: readonly string[],
  subscriptions: readonly ProductQueryWithQuery[],
): Promise<ChangedProduct> {
  const ownDomain = competitorDomain(product.url);
  const skipped: SkippedItem[] = [];
  const websites = new Map<string, string>();

  for (const item of items) {
    const domain = publicCompetitorDomain(item);

    if (domain === null) {
      skipped.push({ item, reason: "not_a_website" });
    } else if (domain === ownDomain) {
      skipped.push({ item, reason: "own_website" });
    } else if (!websites.has(domain)) {
      websites.set(domain, item);
    }
  }

  const results = await Promise.all(
    Array.from(websites, async ([domain, item]) => ({
      found: await findCompetitor(product, domain),
      item,
    })),
  );
  const { change, product: stored } = await storeCompetitors(
    await findOrganizationProduct(product.organizationId, product.id),
    (known) => withFound(known, results),
  );
  const live = liveOf(subscriptions);
  const missing = change.added
    .flatMap(competitorSearches)
    .filter((search) => !live.some(({ query }) => isSameSearch(query, search)));

  for (const search of missing) {
    await subscribeProduct({ ...search, product });
  }

  return { product: stored, skipped: [...skipped, ...change.refused] };
}

function inCampaign(product: CampaignProduct, { campaignId, rows }: CampaignProduct) {
  return product.campaignId === campaignId
    ? product
    : productOfCampaign(product.rows.product, rows.campaign);
}

async function searchesOf({ campaignId }: CampaignProduct): Promise<ProductQueryWithQuery[]> {
  return repositories.productQuery.listByCampaignId(campaignId);
}

export async function changeTracking(
  first: CampaignProduct,
  change: TrackingChange,
  campaign: CampaignProduct = first,
): Promise<ChangedProduct> {
  if (!(await wasStarted(campaign))) {
    const { product: changed, skipped } = await changeKeywords(campaign, change);
    const rest = await changeTracking(first, { ...change, addPhrases: [], removePhrases: [] });

    return { product: inCampaign(rest.product, changed), skipped: [...skipped, ...rest.skipped] };
  }

  const phrasesNotRemoved = await removePhrases(
    campaign,
    change.removePhrases,
    liveOf(await searchesOf(campaign)),
  );
  const removal = await removeCompetitors(
    first,
    change.removeCompetitors,
    liveOf(await searchesOf(first)),
  );

  const [ownSearches, firstSearches] = await Promise.all([searchesOf(campaign), searchesOf(first)]);
  const [phrasesNotAdded, addition] = await Promise.all([
    addPhrases(campaign, change.addPhrases, ownSearches),
    addCompetitors(removal.product, change.addCompetitors, firstSearches),
  ]);

  return {
    product: inCampaign(addition.product, campaign),
    skipped: [...phrasesNotRemoved, ...removal.skipped, ...phrasesNotAdded, ...addition.skipped],
  };
}
