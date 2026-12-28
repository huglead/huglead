import {
  type CampaignProduct,
  type ProductQueryWithQuery,
  repositories,
  type SignalSource,
} from "@huglead/db";
import { productLimits } from "@huglead/shared/constants";
import { updateCampaignProduct } from "../campaign-product.js";
import { competitorDomain, isSameSearch, queryFingerprint } from "../fingerprint.js";
import { signalSources, type SignalSources } from "../sources/registry.js";
import { subscribeProduct } from "../subscriptions.js";
import { holdOtherCampaigns } from "../targeting/send-change.js";
import { cleanUntrustedText } from "../untrusted-text.js";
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

export async function changeTracking(
  product: CampaignProduct,
  change: TrackingChange,
): Promise<ChangedProduct> {
  const live = liveOf(await repositories.productQuery.listByCampaignId(product.campaignId));
  const phrasesNotRemoved = await removePhrases(product, change.removePhrases, live);
  const removal = await removeCompetitors(product, change.removeCompetitors, live);

  const subscriptions = await repositories.productQuery.listByCampaignId(product.campaignId);
  const [phrasesNotAdded, addition] = await Promise.all([
    addPhrases(product, change.addPhrases, subscriptions),
    addCompetitors(removal.product, change.addCompetitors, subscriptions),
  ]);

  return {
    product: addition.product,
    skipped: [...phrasesNotRemoved, ...removal.skipped, ...phrasesNotAdded, ...addition.skipped],
  };
}
