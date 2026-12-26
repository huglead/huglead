import { leadSortDirections } from "@huglead/shared/constants";
import type { LeadSort, SortDirection } from "@huglead/shared/dtos";
import type { LeadOrder } from "./leads-view";

export interface LeadOrderOption extends LeadOrder {
  label: string;
  value: string;
}

const orderLabels: Record<LeadSort, Record<SortDirection, string>> = {
  score: { desc: "Best AI score", asc: "Lowest AI score" },
  found: { desc: "Newest", asc: "Oldest" },
  contact: { asc: "Contact A to Z", desc: "Contact Z to A" },
  company: { asc: "Company A to Z", desc: "Company Z to A" },
  signal: { asc: "Signal", desc: "Signal, reversed" },
  status: { asc: "Status", desc: "Status, reversed" },
};

const OFFERED_ORDERS: readonly LeadOrder[] = [
  { direction: "desc", sort: "score" },
  { direction: "desc", sort: "found" },
  { direction: "asc", sort: "found" },
  { direction: "asc", sort: "contact" },
  { direction: "asc", sort: "company" },
  { direction: "asc", sort: "signal" },
  { direction: "asc", sort: "status" },
];

export function leadOrderValue({ direction, sort }: LeadOrder): string {
  return `${sort}-${direction}`;
}

export function leadOrderOptions(shown: LeadOrder): LeadOrderOption[] {
  const isOffered = OFFERED_ORDERS.some((order) => leadOrderValue(order) === leadOrderValue(shown));

  return (isOffered ? OFFERED_ORDERS : [...OFFERED_ORDERS, shown]).map(({ direction, sort }) => ({
    direction,
    label: orderLabels[sort][direction],
    sort,
    value: leadOrderValue({ direction, sort }),
  }));
}

export function nextLeadOrder(shown: LeadOrder, sort: LeadSort): LeadOrder {
  if (shown.sort !== sort) {
    return { direction: leadSortDirections[sort], sort };
  }

  return { direction: shown.direction === "asc" ? "desc" : "asc", sort };
}
