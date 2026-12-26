import type { LeadStatus, LeadSummaryDto } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { addChangedLead, type ChangedLead } from "../../src/lib/changed-leads";
import { withPickedLeads } from "../../src/lib/picked-leads";
import { previewLeadFixture } from "../support/lead-preview-fixture";

const BEFORE = 1;
const CHANGE = 2;
const AFTER = 3;

function lead(id: string, status: LeadStatus = "ready"): LeadSummaryDto {
  return previewLeadFixture({ id, status });
}

const first = lead("first");
const second = lead("second");
const third = lead("third");
const list = [first, second, third];
const contacted = lead("second", "contacted");

function change(...leads: LeadSummaryDto[]): ChangedLead[] {
  return leads.reduce<ChangedLead[]>(
    (changed, next) => addChangedLead(changed, list, next, CHANGE),
    [],
  );
}

describe("leads whose status was just picked", () => {
  it("keeps the row in its place when the list drops it or sorts it elsewhere", () => {
    const changed = change(contacted);

    for (const [leads, fetchedAt] of [
      [list, BEFORE],
      [[first, third], AFTER],
      [[contacted, first, third], AFTER],
    ] as const) {
      expect(withPickedLeads(leads, changed, ["second"], fetchedAt)).toEqual([
        first,
        contacted,
        third,
      ]);
    }
  });

  it("shows what a later list says about the lead", () => {
    const won = lead("second", "won");

    expect(withPickedLeads([won, first, third], change(contacted), ["second"], AFTER)).toEqual([
      first,
      won,
      third,
    ]);
  });

  it("leaves a lead that was changed in another way to the list", () => {
    const changed = change(contacted, lead("third", "won"));

    expect(withPickedLeads([first], changed, ["third"], AFTER)).toEqual([
      first,
      lead("third", "won"),
    ]);
  });

  it("changes nothing while a pick is not saved", () => {
    expect(withPickedLeads(list, [], ["second"], AFTER)).toEqual(list);
  });
});
