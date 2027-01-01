import { BuyingEvent, type CampaignProduct, type ProductQueryWithQuery } from "@huglead/db";
import { unchosenTrackedEvents } from "@huglead/shared/constants";
import type { QueryDescription } from "../fingerprint.js";

type EventChoice = Pick<CampaignProduct, "trackedEvents">;

export const OPENING_EVENTS: readonly BuyingEvent[] = [
  BuyingEvent.job_opening,
  BuyingEvent.hiring_surge,
];

export function isEventOn({ trackedEvents }: EventChoice, event: BuyingEvent): boolean {
  return (trackedEvents ?? unchosenTrackedEvents).includes(event);
}

export function eventsOf({ kind, source, spec }: QueryDescription): readonly BuyingEvent[] {
  if (spec.type === "people") {
    return [spec.event];
  }

  if (spec.type === "jobs" || (source === "web" && kind === "hiring")) {
    return OPENING_EVENTS;
  }

  return source === "web" && kind === "funding" ? [BuyingEvent.funding] : [];
}

export function coveredEvents(search: QueryDescription): readonly BuyingEvent[] {
  return search.source === "web" && search.kind === "hiring" ? [] : eventsOf(search);
}

export function isSearchWanted(product: EventChoice, search: QueryDescription): boolean {
  const events = eventsOf(search);
  const isUnchosenNews = product.trackedEvents === null && search.source === "web";

  return isUnchosenNews || events.length === 0 || events.some((event) => isEventOn(product, event));
}

export function missingEvents(
  product: EventChoice,
  live: readonly Pick<ProductQueryWithQuery, "query">[],
): BuyingEvent[] {
  const covered = live.flatMap(({ query }) => coveredEvents(query));

  return Object.values(BuyingEvent).filter(
    (event) =>
      isEventOn(product, event) &&
      !covered.includes(event) &&
      (event !== BuyingEvent.funding || product.trackedEvents !== null),
  );
}

export function isEventSearch({ spec }: Pick<QueryDescription, "spec">): boolean {
  return spec.type === "people" || spec.type === "jobs";
}
