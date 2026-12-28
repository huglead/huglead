import {
  type BuyingEvent,
  type CampaignProduct,
  type ProductQueryWithQuery,
  repositories,
} from "@huglead/db";
import { isOwnSearch, ownSearches } from "../../src/engine/profile/own-searches.js";
import { BUYER_SOURCES, competitorSearches, liveOf } from "../../src/engine/profile/searches.js";

export async function liveSubscriptionsOf(campaignId: string): Promise<ProductQueryWithQuery[]> {
  return liveOf(await repositories.productQuery.listByCampaignId(campaignId));
}

function byText(left: unknown, right: unknown): number {
  return JSON.stringify(left).localeCompare(JSON.stringify(right));
}

export async function wantedAndLive(product: CampaignProduct) {
  const { campaignId, competitors, keywords, targetTitles, trackedEvents } = product;
  const subscriptions = await liveSubscriptionsOf(campaignId);
  const live = subscriptions.map(({ query }) => query);
  const phrases = BUYER_SOURCES.map((source) =>
    subscriptions
      .flatMap(({ origin, query: { source: from, spec } }) =>
        origin !== "planned" && spec.type === "phrase" && from === source ? [spec.phrase] : [],
      )
      .toSorted(),
  );
  const watched = live.flatMap(({ spec }) =>
    spec.type === "competitor" || spec.type === "followers" ? [spec] : [],
  );
  const people = live.flatMap(({ spec }) =>
    spec.type === "people" ? [{ event: spec.event, titles: spec.titles }] : [],
  );
  const titles =
    targetTitles.length === 0 ? ["buyer"] : targetTitles.map((title) => title.toLowerCase());
  const lastOfEachName = new Map(competitors.map((competitor) => [competitor.name, competitor]));
  const on = (event: BuyingEvent) => trackedEvents?.includes(event) === true;

  return {
    live: {
      competitors: watched.toSorted(byText),
      jobs: live.filter(({ spec }) => spec.type === "jobs").length,
      own: live
        .filter(isOwnSearch)
        .map(({ spec }) => spec)
        .toSorted(byText),
      people: people.toSorted(byText),
      phrases,
    },
    wanted: {
      competitors: [...lastOfEachName.values()]
        .flatMap(competitorSearches)
        .map(({ spec }) => spec)
        .toSorted(byText),
      jobs: on("job_opening") ? 1 : 0,
      own: ownSearches(product)
        .map(({ spec }) => spec)
        .toSorted(byText),
      people: [
        ...(on("decision_maker") ? [{ event: "decision_maker", titles: [] }] : []),
        ...(on("job_change") ? [{ event: "job_change", titles }] : []),
      ].toSorted(byText),
      phrases: BUYER_SOURCES.map(() => keywords.toSorted()),
    },
  };
}
