import { BuyingEvent, type CampaignIds } from "@huglead/db";
import { defaultTrackedEvents } from "@huglead/shared/constants";
import { isSameSearch, type QueryDescription } from "../fingerprint.js";
import type { EngineMessage, EngineMessageOf, Targeting } from "../messages.js";
import { isEventOn } from "../profile/buying-events.js";
import { wantedCompetitorSearches, watchedCompetitor } from "../profile/searches.js";
import { hasTargets, haveSameTargets } from "./targets.js";

type SearchChange = Omit<
  EngineMessageOf<"targeting.apply">,
  "campaignId" | "changedAt" | "productId" | "type"
>;

interface ChangedTargeting extends CampaignIds {
  after: Targeting;
  before: Targeting;
  changedAt: string;
  live: readonly QueryDescription[];
}

export function targetingOf(product: Targeting, changes: Partial<Targeting> = {}): Targeting {
  return {
    competitors: changes.competitors ?? product.competitors,
    exclusions: changes.exclusions ?? product.exclusions,
    keywords: changes.keywords ?? product.keywords,
    targetCompanySizes: changes.targetCompanySizes ?? product.targetCompanySizes,
    targetCompanyTypes: changes.targetCompanyTypes ?? product.targetCompanyTypes,
    targetIndustries: changes.targetIndustries ?? product.targetIndustries,
    targetLocations: changes.targetLocations ?? product.targetLocations,
    targetTitles: changes.targetTitles ?? product.targetTitles,
    trackedEvents: changes.trackedEvents ?? product.trackedEvents,
  };
}

function without(left: readonly string[], right: readonly string[]): string[] {
  return left.filter((item) => !right.includes(item));
}

function watchedOnlyIn(
  left: readonly QueryDescription[],
  right: readonly QueryDescription[],
): string[] {
  const watched = left
    .filter((search) => !right.some((other) => isSameSearch(search, other)))
    .flatMap((query) => watchedCompetitor({ query }) ?? []);

  return [...new Set(watched)];
}

function competitorsKey({ competitors }: Targeting): string {
  return competitors
    .map(({ domain, linkedinUrl, name, xHandle }) =>
      JSON.stringify([name, domain, linkedinUrl, xHandle]),
    )
    .toSorted()
    .join("\n");
}

function searchChange(
  before: Targeting,
  after: Targeting,
  running: readonly QueryDescription[] = wantedCompetitorSearches(before.competitors),
): SearchChange | null {
  const wanted = wantedCompetitorSearches(after.competitors);
  const haveTargetsChanged = !haveSameTargets(before, after);
  const haveExclusionsChanged =
    hasTargets(after) && before.exclusions.join("\n") !== after.exclusions.join("\n");
  const lists = {
    addedCompetitors: watchedOnlyIn(wanted, running),
    addedKeywords: without(after.keywords, before.keywords),
    removedCompetitors: watchedOnlyIn(running, wanted),
    removedKeywords: without(before.keywords, after.keywords),
  };
  const isChanged =
    haveTargetsChanged ||
    competitorsKey(before) !== competitorsKey(after) ||
    haveExclusionsChanged ||
    Object.values(lists).some((list) => list.length > 0);

  return isChanged ? { ...lists, haveTargetsChanged } : null;
}

function eventsKey({ trackedEvents }: Targeting): string {
  return (trackedEvents ?? defaultTrackedEvents).toSorted().join("\n");
}

function haveSameEvents(left: Targeting, right: Targeting): boolean {
  return eventsKey(left) === eventsKey(right);
}

export function startsWork(before: Targeting, after: Targeting): boolean {
  return searchChange(before, after) !== null || !haveSameEvents(before, after);
}

export function workFor({
  after,
  before,
  campaignId,
  changedAt,
  live,
  productId,
}: ChangedTargeting): EngineMessage[] {
  const change = searchChange(before, after, live);
  const work: EngineMessage[] =
    change === null
      ? []
      : [{ type: "targeting.apply", productId, campaignId, changedAt, ...change }];

  if (change?.haveTargetsChanged !== true && !haveSameEvents(before, after)) {
    const switchedOn = Object.values(BuyingEvent).filter(
      (event) => isEventOn(after, event) && !isEventOn(before, event),
    );
    work.push({ type: "events.plan", productId, campaignId, switchedOn });
  }

  return work;
}
