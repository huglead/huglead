import { LeadSortSchema, SortDirectionSchema } from "@huglead/shared/dtos";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { leadOrderOptions, leadOrderValue, nextLeadOrder } from "../../src/lib/lead-order";
import type { LeadOrder } from "../../src/lib/leads-view";

const OFFERED = [
  "Best AI score",
  "Newest",
  "Oldest",
  "Contact A to Z",
  "Company A to Z",
  "Signal",
  "Status",
];

const order: fc.Arbitrary<LeadOrder> = fc.record({
  direction: fc.constantFrom(...SortDirectionSchema.options),
  sort: fc.constantFrom(...LeadSortSchema.options),
});

describe("leadOrderOptions", () => {
  it.each<[LeadOrder, string[]]>([
    [{ direction: "desc", sort: "score" }, OFFERED],
    [{ direction: "asc", sort: "status" }, OFFERED],
    [{ direction: "asc", sort: "score" }, [...OFFERED, "Lowest AI score"]],
    [{ direction: "desc", sort: "contact" }, [...OFFERED, "Contact Z to A"]],
  ])("offers for %j the usual orders and the one shown", (shown, labels) => {
    expect(leadOrderOptions(shown).map(({ label }) => label)).toEqual(labels);
  });

  it("has exactly one option for any order shown", () => {
    fc.assert(
      fc.property(order, (shown) => {
        const options = leadOrderOptions(shown).filter(
          ({ value }) => value === leadOrderValue(shown),
        );

        expect(options).toEqual([expect.objectContaining(shown)]);
      }),
    );
  });
});

describe("nextLeadOrder", () => {
  it("turns the shown order round, and starts another in its usual direction", () => {
    const best: LeadOrder = { direction: "desc", sort: "score" };

    expect(nextLeadOrder(best, "score")).toEqual({ direction: "asc", sort: "score" });
    expect(nextLeadOrder(best, "company")).toEqual({ direction: "asc", sort: "company" });
    expect(nextLeadOrder({ direction: "desc", sort: "company" }, "found")).toEqual({
      direction: "desc",
      sort: "found",
    });
  });

  it("comes back to the same order after two clicks", () => {
    fc.assert(
      fc.property(order, (shown) => {
        expect(nextLeadOrder(nextLeadOrder(shown, shown.sort), shown.sort)).toEqual(shown);
      }),
    );
  });
});
