import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  draftedTargeting,
  EMPTY_TARGETING_DRAFT,
  hasTypedText,
  storedTargeting,
  targetingChanges,
  targetingFields,
  targetingProblem,
  withChanges,
  withoutFields,
  withoutSaved,
  withoutSuggestion,
  withoutUnchanged,
  withSuggestion,
  type Targeting,
  type TargetingDraft,
} from "../../src/lib/targeting-draft";
import { productFixture } from "../support/product-fixture";

const GLOBEX = {
  domain: "globex.example",
  linkedinUrl: null,
  logoUrl: null,
  name: "Globex",
  xHandle: null,
};
const PRODUCT = productFixture({
  competitors: [GLOBEX],
  exclusions: ["Students"],
  keywords: ["new logo"],
  targetCompanySizes: ["1-10"],
  targetCompanyTypes: ["Startup"],
  targetIndustries: ["Design"],
  targetLocations: ["Ireland"],
  targetTitles: ["Owner"],
  trackedEvents: ["funding"],
  website: "https://fernstudio.example",
});
const STORED = storedTargeting(PRODUCT);

describe("storedTargeting", () => {
  it("is empty without a product", () => {
    expect(storedTargeting(null)).toEqual({
      competitors: [],
      exclusions: [],
      keywords: [],
      targetCompanySizes: [],
      targetCompanyTypes: [],
      targetIndustries: [],
      targetLocations: [],
      targetTitles: [],
      trackedEvents: [],
    });
  });

  it("leaves out choices that no longer exist, so that saving cannot fail on them", () => {
    const stored = storedTargeting({
      ...PRODUCT,
      targetCompanySizes: ["1-10", "3-4"],
      targetIndustries: ["Design", "Alchemy"],
      targetLocations: ["Atlantis"],
    });

    expect(stored).toMatchObject({
      targetCompanySizes: ["1-10"],
      targetIndustries: ["Design"],
      targetLocations: [],
    });
  });
});

describe("draftedTargeting", () => {
  it("shows what was changed over what is stored, also when it was emptied", () => {
    const draft: TargetingDraft = {
      ...EMPTY_TARGETING_DRAFT,
      typed: {},
      values: { exclusions: [], targetTitles: ["Chef"] },
    };

    expect(draftedTargeting(STORED, EMPTY_TARGETING_DRAFT)).toEqual(STORED);
    expect(draftedTargeting(STORED, draft)).toEqual({
      ...STORED,
      exclusions: [],
      targetTitles: ["Chef"],
    });
  });
});

describe("withChanges", () => {
  it("takes the stored list for what the person saw when nothing else is known", () => {
    const draft: TargetingDraft = { ...EMPTY_TARGETING_DRAFT, values: { competitors: [GLOBEX] } };

    expect(withChanges(draft, { competitors: [] }, STORED).before.competitors).toEqual([GLOBEX]);
  });
});

describe("targetingChanges", () => {
  it("has nothing to save when nothing changed, or when it was changed back", () => {
    const changedBack: TargetingDraft = {
      ...EMPTY_TARGETING_DRAFT,
      typed: { exclusions: " , ", targetTitles: "owner" },
      values: { targetTitles: ["Owner"] },
    };

    expect(targetingChanges(PRODUCT, EMPTY_TARGETING_DRAFT, ["targetTitles"])).toBeNull();
    expect(targetingChanges(PRODUCT, changedBack, ["targetTitles", "exclusions"])).toBeNull();
  });

  it("saves only what changed among the asked fields", () => {
    const draft: TargetingDraft = {
      ...EMPTY_TARGETING_DRAFT,
      typed: {},
      values: {
        exclusions: [],
        targetIndustries: ["Legal"],
        targetLocations: ["Ireland"],
        targetTitles: ["Chef"],
      },
    };

    expect(targetingChanges(PRODUCT, draft, ["targetIndustries", "targetLocations"])).toEqual({
      targetIndustries: ["Legal"],
    });
    expect(targetingChanges(PRODUCT, draft, ["exclusions"])).toEqual({ exclusions: [] });
  });

  it("takes along what was typed but not added yet", () => {
    const draft: TargetingDraft = {
      ...EMPTY_TARGETING_DRAFT,
      typed: { exclusions: "Acme, Inc., Agencies", targetTitles: "Chef" },
      values: { targetTitles: ["Owner", "Baker"] },
    };

    expect(targetingChanges(PRODUCT, draft, ["targetTitles"])).toEqual({
      targetTitles: ["Owner", "Baker", "Chef"],
    });
    expect(targetingChanges(PRODUCT, draft, ["exclusions"])).toEqual({
      exclusions: ["Students", "Acme, Inc.", "Agencies"],
    });
  });
});

describe("targetingChanges of the signals, keywords and competitors", () => {
  it("saves a field that is always saved, also when nothing was changed", () => {
    expect(
      targetingChanges(PRODUCT, EMPTY_TARGETING_DRAFT, ["trackedEvents"], ["trackedEvents"]),
    ).toEqual({ trackedEvents: ["funding"] });
    expect(targetingChanges(PRODUCT, EMPTY_TARGETING_DRAFT, ["trackedEvents"])).toBeNull();
  });

  it("takes along a typed keyword", () => {
    const draft: TargetingDraft = {
      ...EMPTY_TARGETING_DRAFT,
      typed: { keywords: "logo for a cafe" },
      values: {},
    };

    expect(targetingChanges(PRODUCT, draft, ["competitors", "keywords"])).toEqual({
      keywords: ["new logo", "logo for a cafe"],
    });
  });
});

describe("targetingProblem", () => {
  const TEN = Array.from({ length: 10 }, (_, index) => `keyword ${String(index)}`);
  const FULL = "10 is the most you can add. Remove one to add another.";

  it("names the first field with text that cannot be added, of the fields to save", () => {
    const draft: TargetingDraft = {
      ...EMPTY_TARGETING_DRAFT,
      typed: { keywords: "logo", targetTitles: "Chef" },
      values: { keywords: TEN },
    };

    expect(targetingProblem(PRODUCT, draft, targetingFields)).toEqual({
      field: "keywords",
      text: FULL,
    });
    expect(targetingProblem(PRODUCT, draft, ["targetTitles", "trackedEvents"])).toBeNull();
    expect(
      targetingProblem(null, { ...EMPTY_TARGETING_DRAFT, typed: { keywords: "?!" }, values: {} }, [
        "keywords",
      ]),
    ).toEqual({
      field: "keywords",
      text: "Use letters or numbers.",
    });
  });

  it("lets a typed value through that is already in the list", () => {
    const draft: TargetingDraft = {
      ...EMPTY_TARGETING_DRAFT,
      typed: { keywords: "Keyword 3" },
      values: { keywords: TEN },
    };

    expect(targetingProblem(PRODUCT, draft, ["keywords"])).toBeNull();
    expect(targetingChanges(PRODUCT, draft, ["keywords"])).toEqual({ keywords: TEN });
  });
});

describe("hasTypedText", () => {
  it("counts text that was not added yet, in the asked fields only", () => {
    const draft: TargetingDraft = {
      ...EMPTY_TARGETING_DRAFT,
      typed: { keywords: "cafe", targetTitles: " " },
      values: {},
    };

    expect(hasTypedText(draft, ["trackedEvents", "keywords"])).toBe(true);
    expect(hasTypedText(draft, ["targetTitles", "exclusions", "targetIndustries"])).toBe(false);
  });
});

describe("a suggestion in the draft", () => {
  const held: TargetingDraft = {
    ...EMPTY_TARGETING_DRAFT,
    typed: { exclusions: "Stud" },
    values: { exclusions: ["Agencies"], targetTitles: ["Owner"] },
  };
  const suggested = withSuggestion(
    held,
    { targetIndustries: ["Design"], targetTitles: ["Chef"] },
    STORED,
  );

  it("replaces the targets, and gives back what they replaced", () => {
    expect(suggested.values).toMatchObject({
      exclusions: ["Agencies"],
      targetIndustries: ["Design"],
      targetTitles: ["Chef"],
    });
    expect(withoutSuggestion(suggested)).toEqual(held);
  });

  it("keeps other changes when it is taken back", () => {
    const changed = withChanges(
      suggested,
      { exclusions: [], targetTitles: ["Chef", "Baker"] },
      STORED,
    );

    expect(withoutSuggestion(changed)).toEqual({
      before: { exclusions: STORED.exclusions },
      storedBefore: {},
      typed: held.typed,
      values: { exclusions: [], targetTitles: ["Owner"] },
    });
  });

  it("is forgotten once it was saved, or once nothing of it is left", () => {
    const saved = withoutSaved(suggested, suggested, ["targetIndustries", "targetTitles"], STORED);
    const emptied = withChanges(suggested, { targetIndustries: [], targetTitles: [] }, STORED);

    expect(saved.replaced).toBeUndefined();
    expect(emptied.replaced).toBeUndefined();
    expect(withChanges(emptied, { targetTitles: ["Lawyer"] }, STORED).replaced).toBeUndefined();
  });
});

describe("withoutUnchanged", () => {
  it("lets go of what equals the stored choice, so that a later one shows", () => {
    const draft: TargetingDraft = {
      ...EMPTY_TARGETING_DRAFT,
      typed: { keywords: "cafe" },
      values: { exclusions: ["Agencies"], targetTitles: ["Owner"] },
    };

    expect(withoutUnchanged(draft, STORED)).toEqual({
      ...EMPTY_TARGETING_DRAFT,
      typed: { keywords: "cafe" },
      values: { exclusions: ["Agencies"] },
    });
  });

  it("returns the same draft when every change is one", () => {
    const draft: TargetingDraft = { ...EMPTY_TARGETING_DRAFT, values: { targetTitles: [] } };

    expect(withoutUnchanged(draft, STORED)).toBe(draft);
  });
});

describe("withoutFields", () => {
  it("forgets everything about the given fields and nothing else", () => {
    const draft: TargetingDraft = {
      ...EMPTY_TARGETING_DRAFT,
      typed: { keywords: "cafe", targetTitles: "Chef" },
      values: { exclusions: ["Agencies"], keywords: ["bakery"] },
    };

    expect(withoutFields(draft, ["keywords"])).toEqual({
      ...EMPTY_TARGETING_DRAFT,
      typed: { targetTitles: "Chef" },
      values: { exclusions: ["Agencies"] },
    });
  });
});

describe("withoutSaved", () => {
  const saved: TargetingDraft = {
    ...EMPTY_TARGETING_DRAFT,
    typed: { targetTitles: "Chef" },
    values: { exclusions: ["Agencies"], targetTitles: ["Owner", "Baker"] },
  };

  it("forgets the saved fields and keeps the others", () => {
    const left = withoutSaved(saved, saved, ["targetTitles", "targetIndustries"], STORED);

    expect(left).toEqual({
      ...EMPTY_TARGETING_DRAFT,
      typed: {},
      values: { exclusions: ["Agencies"] },
    });
  });

  it("keeps whatever was changed or typed while the save was running", () => {
    fc.assert(
      fc.property(fc.array(fc.string(), { maxLength: 4 }), fc.string(), (titles, text) => {
        const draft: TargetingDraft = {
          ...EMPTY_TARGETING_DRAFT,
          typed: { targetTitles: `${text}!` },
          values: { ...saved.values, targetTitles: titles },
        };
        const left = withoutSaved(draft, saved, ["targetTitles"], STORED);

        expect(left.values.targetTitles).toEqual(titles);
        expect(left.typed.targetTitles).toBe(`${text}!`);
      }),
    );
  });

  describe("with industries changed while they were being saved, where none means All", () => {
    const FIELDS = ["targetIndustries"] as const;
    const withIndustries = (targetIndustries: Targeting["targetIndustries"]): Targeting => ({
      ...STORED,
      targetIndustries,
    });
    // The person picks one after another list, or none, was sent. An agent had stored Legal.
    const shownAfter = (wanted: TargetingDraft, seen: Targeting, answer: Targeting) => {
      const picked = withChanges(wanted, { targetIndustries: ["Education"] }, seen);
      return withoutSaved(picked, wanted, FIELDS, answer);
    };
    const REMOVED = withChanges(EMPTY_TARGETING_DRAFT, { targetIndustries: [] }, STORED);

    it("keeps an agent's that the save left there", () => {
      const legal = withIndustries(["Legal"]);
      const left = shownAfter(REMOVED, STORED, legal);

      expect(draftedTargeting(legal, left).targetIndustries).toEqual(["Legal", "Education"]);
    });

    it("keeps only the person's once an agent chose All and both left it", () => {
      const left = shownAfter(REMOVED, STORED, withIndustries(["Legal"]));
      const picked = withChanges(left, { targetIndustries: ["Design"] }, withIndustries([]));

      expect(draftedTargeting(withIndustries(["Legal"]), picked).targetIndustries).toEqual([
        "Design",
      ]);
    });

    it("keeps it also when a suggestion for them is taken back", () => {
      const legal = withIndustries(["Legal"]);
      const left = shownAfter(REMOVED, STORED, legal);
      const suggested = withSuggestion(left, { targetIndustries: ["Insurance"] }, legal);

      expect(draftedTargeting(legal, withoutSuggestion(suggested)).targetIndustries).toEqual([
        "Legal",
        "Education",
      ]);
    });

    it("keeps only the person's when both left All", () => {
      const all = withIndustries([]);
      const legal = withIndustries(["Legal"]);

      expect(
        draftedTargeting(legal, shownAfter(REMOVED, STORED, all)).targetIndustries,
        "which the save had stored",
      ).toEqual(["Education"]);
      expect(
        draftedTargeting(legal, shownAfter(EMPTY_TARGETING_DRAFT, all, legal)).targetIndustries,
        "which was stored before a save of something else",
      ).toEqual(["Education"]);
    });
  });
});
