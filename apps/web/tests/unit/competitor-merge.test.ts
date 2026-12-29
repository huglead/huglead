import { productLimits } from "@huglead/shared/constants";
import { UpdateProductBodySchema } from "@huglead/shared/validators";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { mergedCompetitors, openedIndex, seenRows } from "../../src/lib/competitor-merge";
import { NO_COMPETITOR, type Competitor } from "../../src/lib/competitors";

function merged(
  mine: readonly Competitor[],
  before: readonly Competitor[],
  theirs: readonly Competitor[],
): Competitor[] {
  return mergedCompetitors({ before, mine, theirs });
}

function company(name: string): Competitor {
  const key = name.toLowerCase();
  return {
    domain: `${key}.example`,
    linkedinUrl: `https://linkedin.com/company/${key}`,
    logoUrl: null,
    name,
    xHandle: null,
  };
}

const NAMED: Competitor = {
  ...NO_COMPETITOR,
  linkedinUrl: "https://linkedin.com/company/globex",
  name: "Globex",
};
const NAMESAKE: Competitor = {
  ...NO_COMPETITOR,
  linkedinUrl: "https://linkedin.com/company/globex-print",
  name: "Globex",
};

describe("openedIndex", () => {
  const opened = { among: [NAMED, NAMESAKE], stored: NAMED };

  it("finds the row by its link when it was renamed and moved elsewhere", () => {
    expect(openedIndex([NAMESAKE, { ...NAMED, name: "Globex Corp" }], opened)).toBe(1);
  });

  it("finds the row when its only link was corrected elsewhere", () => {
    const corrected = { ...NAMED, linkedinUrl: "https://linkedin.com/company/globex-hq" };

    expect(openedIndex([NAMESAKE, corrected], opened)).toBe(1);
  });

  it("finds no row when it was removed, even if another has its name", () => {
    const unlinked = { ...NO_COMPETITOR, name: "Globex" };

    expect(openedIndex([NAMESAKE], opened)).toBe(-1);
    expect(openedIndex([unlinked], { among: [NAMED, unlinked], stored: NAMED })).toBe(-1);
  });

  it("finds no row for a new competitor", () => {
    expect(openedIndex([NAMED], { among: [], stored: null })).toBe(-1);
  });
});

describe("rows whose links an agent moved around", () => {
  const page = (name: string) => `https://linkedin.com/company/${name}`;
  const acme = { ...NO_COMPETITOR, linkedinUrl: page("acme"), name: "Acme" };
  const acmeUk = { ...NO_COMPETITOR, linkedinUrl: page("acme-uk"), name: "Acme UK" };

  it("keeps a row that took over the page of one the person removed", () => {
    const site = { ...NO_COMPETITOR, domain: "acme.example", name: "Acme" };
    const software = { ...acme, name: "Acme Software" };
    const both = { ...site, linkedinUrl: acme.linkedinUrl };

    expect(merged([site], [site, software], [both])).toEqual([both]);
  });

  it("keeps both rows, and the dialog on its own, when two pages were swapped", () => {
    const before = [acme, acmeUk];
    const swapped = [
      { ...acme, linkedinUrl: acmeUk.linkedinUrl },
      { ...acmeUk, linkedinUrl: acme.linkedinUrl },
    ];
    const edited = { ...acmeUk, xHandle: "acmeuk" };

    expect(openedIndex(swapped, { among: before, stored: acmeUk })).toBe(1);
    expect(merged([acme, edited], before, swapped)).toEqual([acme, edited]);
  });

  it("keeps namesakes apart when the only link of each was corrected", () => {
    const before = [NAMED, NAMESAKE];
    const corrected = [
      { ...NAMED, linkedinUrl: page("globex-hq") },
      { ...NAMESAKE, linkedinUrl: page("globex-prints") },
    ];
    const typed = company("Initech");

    expect(merged([...before, typed], before, corrected)).toEqual([...corrected, typed]);
  });
});

describe("mergedCompetitors", () => {
  const BEFORE = [company("Acme"), company("Globex"), company("Hooli")];
  const action = fc.constantFrom("change", "keep", "remove");
  const side = fc.record({
    actions: fc.tuple(action, action, action),
    adds: fc.boolean(),
  });

  function done(
    row: Competitor,
    chosen: "change" | "keep" | "remove",
    changes: Partial<Competitor>,
  ): Competitor[] {
    return chosen === "remove" ? [] : [chosen === "change" ? { ...row, ...changes } : row];
  }

  it("keeps what each side did, and the person's word on the rows they touched", () => {
    fc.assert(
      fc.property(side, side, (person, agent) => {
        const mine = (row: Competitor, index: number) =>
          done(row, person.actions[index] ?? "keep", { name: `${row.name} by hand` });
        const theirs = (row: Competitor, index: number) =>
          done(row, agent.actions[index] ?? "keep", { domain: null, xHandle: "agent" });
        const typed = person.adds ? [company("Initech")] : [];
        const sent = agent.adds ? [company("Umbrella")] : [];
        const isKept = (index: number) => person.actions[index] === "keep";

        const kept = merged([...BEFORE.flatMap(mine), ...typed], BEFORE, [
          ...BEFORE.flatMap(theirs),
          ...sent,
        ]);

        expect(kept).toEqual([
          ...BEFORE.flatMap((row, index) =>
            isKept(index) ? theirs(row, index) : mine(row, index),
          ),
          ...typed,
          ...sent,
        ]);
      }),
    );
  });

  it("repeats no company that an agent added or moved a row to and the person added", () => {
    const [acme, globex] = [company("Acme"), company("Globex")];
    const typed = { ...company("Initech"), xHandle: "initech" };
    const moved = { ...globex, domain: "initech.example" };

    expect(merged([acme, typed], [acme], [acme, company("Initech")])).toEqual([acme, typed]);
    expect(merged([globex, typed], [globex], [moved])).toEqual([globex, typed]);
  });

  it("shows the company that both added once the person's is another one, not once it is removed", () => {
    const [hooli, typed] = [company("Hooli"), { ...company("Initech"), xHandle: "initech" }];
    const theirs = [company("Initech")];
    const changed = (mine: readonly Competitor[], next: readonly Competitor[]) =>
      merged(next, seenRows({ before: [], mine, theirs }, next), theirs);

    expect(changed([typed], [hooli])).toEqual([hooli, ...theirs]);
    expect(changed([typed], [typed, hooli])).toEqual([typed, hooli]);
    expect(changed([typed, hooli], [typed])).toEqual([typed]);
    expect(changed([typed], [])).toEqual([]);
  });

  it.each(["Initech", "Initech Inc."])(
    "keeps one row when the person corrects the link of a company that an agent added as %s",
    (name) => {
      const typed = { ...NO_COMPETITOR, domain: "initech.example", name: "Initech" };
      const corrected = { ...typed, domain: "initech.test" };
      const theirs = [{ ...company("Initech"), name }];
      const before = seenRows({ before: [], mine: [typed], theirs }, [corrected]);

      expect(merged([corrected], before, theirs)).toEqual([corrected]);
    },
  );

  it("shows an agent's other company once the person corrects the link that hid it", () => {
    const globex = company("Globex");
    const typed = { ...globex, name: "Acme" };
    const corrected = company("Acme");
    const before = seenRows({ before: [], mine: [typed], theirs: [globex] }, [corrected]);

    expect(merged([typed], [], [globex])).toEqual([typed]);
    expect(merged([corrected], before, [globex])).toEqual([corrected, globex]);
  });

  it("shows the company that both added when the person's got an X account and then is another one", () => {
    const typed = { ...NO_COMPETITOR, domain: "initech.example", name: "Initech" };
    const [hooli, followed] = [company("Hooli"), { ...typed, xHandle: "initech" }];
    const theirs = [company("Initech")];
    const before = seenRows({ before: [], mine: [typed], theirs }, [followed]);
    const later = seenRows({ before, mine: [followed], theirs }, [hooli]);

    expect(merged([followed], before, theirs)).toEqual([followed]);
    expect(merged([hooli], later, theirs)).toEqual([hooli, ...theirs]);
  });

  it("shows an agent's company that stood behind the person's once it is another one", () => {
    const acme = company("Acme");
    const byHand = { ...acme, name: "Acme by hand" };
    const behind = { ...acme, name: "Globex" };
    const theirs = [
      { ...NO_COMPETITOR, name: "Globex" },
      { ...acme, name: "Hooli" },
    ];
    const changed = (next: readonly Competitor[]) => {
      const before = seenRows({ before: [acme], mine: [byHand], theirs: [behind] }, next);
      expect(merged(next, before, [behind])).toEqual(next);

      return merged(next, before, theirs);
    };
    const again = { ...acme, name: "Acme once more" };

    expect(changed([again])).toEqual([again, theirs[0]]);
    expect(changed([acme])).toEqual([acme, theirs[0]]);
    expect(changed([])).toEqual([theirs[0]]);
  });

  it("does not bring back a removed company whose page an agent finds and then renames", () => {
    const unlinked = { ...NO_COMPETITOR, name: "Globex" };
    const next = [company("Initech")];
    const before = seenRows({ before: [unlinked], mine: [], theirs: [NAMED] }, next);

    expect(merged(next, before, [{ ...NAMED, name: "Globex Print" }])).toEqual(next);
  });

  it("matches each of two identical rows to its own when an agent finds their links", () => {
    const unlinked = { ...NO_COMPETITOR, name: "Globex" };
    const before = [unlinked, { ...unlinked }];
    const typed = company("Initech");

    expect(merged([...before, typed], before, [NAMED, NAMESAKE])).toEqual([NAMED, NAMESAKE, typed]);
  });

  it("does not bring a removed row back under a namesake", () => {
    const unlinked = { ...NO_COMPETITOR, name: "Globex" };
    const typed = company("Initech");

    expect(merged([NAMED, unlinked, typed], [NAMED, unlinked], [unlinked])).toEqual([
      unlinked,
      typed,
    ]);
  });

  it("can always be saved, and never drops a row of the person to fit", () => {
    const max = productLimits.competitors.MAX_ITEMS;
    const mine = ["One", "Two", "Three", "Four", "Five", "Six"].slice(0, max).map(company);
    const kept = merged(mine, mine.slice(1), [...mine.slice(1), company("Seven")]);

    expect(kept).toEqual(mine);
    expect(UpdateProductBodySchema.safeParse({ competitors: kept }).success).toBe(true);
  });
});
