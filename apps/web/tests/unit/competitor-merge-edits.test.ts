import { productLimits } from "@huglead/shared/constants";
import { UpdateProductBodySchema } from "@huglead/shared/validators";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { firstProblem } from "../../src/lib/competitor-draft";
import {
  competitorIndex,
  competitorProblems,
  NO_COMPETITOR,
  type Competitor,
} from "../../src/lib/competitors";
import {
  draftedTargeting,
  EMPTY_TARGETING_DRAFT,
  storedTargeting,
  withChanges,
  withoutSaved,
  withoutUnchanged,
  type TargetingDraft,
} from "../../src/lib/targeting-draft";

const { MAX_ITEMS } = productLimits.competitors;
const KEYS = ["acme", "acme-uk", "globex", "hooli", "initech", "umbrella", "vandelay", "wonka"];

type Move = "add" | "correct" | "edit" | "remove" | "swap";

interface Step {
  by: "agent" | "person" | "save";
  key: string;
  link: "both" | "domain" | "linkedinUrl" | "none";
  move: Move;
  row: number;
}

const step: fc.Arbitrary<Step> = fc.record({
  by: fc.constantFrom("agent", "person", "person", "save"),
  key: fc.constantFrom(...KEYS),
  link: fc.constantFrom("both", "domain", "linkedinUrl", "none"),
  move: fc.constantFrom<Move>("add", "correct", "edit", "remove", "swap"),
  row: fc.nat({ max: MAX_ITEMS - 1 }),
});

function idOf({ logoUrl }: Competitor): string {
  return logoUrl ?? "";
}

function withLinks(row: Competitor, { key, link }: Step): Competitor {
  return {
    ...row,
    domain: link === "both" || link === "domain" ? `${key}.example` : null,
    linkedinUrl:
      link === "both" || link === "linkedinUrl" ? `https://linkedin.com/company/${key}` : null,
  };
}

function isAllowed(rows: readonly Competitor[]): boolean {
  return (
    rows.length <= MAX_ITEMS &&
    rows.every((row, index) => {
      const problems = competitorProblems(row, rows.toSpliced(index, 1), null);
      return firstProblem(problems) === null;
    })
  );
}

function moved(rows: readonly Competitor[], change: Step, id: string): Competitor[] {
  const index = rows.length === 0 ? 0 : change.row % rows.length;
  const row = rows[index];
  const other = rows[(index + 1) % rows.length];

  if (change.move === "add") {
    return [...rows, withLinks({ ...NO_COMPETITOR, logoUrl: id, name: `Rival ${id}` }, change)];
  }

  if (row === undefined || other === undefined) {
    return [...rows];
  }

  if (change.move === "remove") {
    return rows.toSpliced(index, 1);
  }

  if (change.move === "correct") {
    return rows.with(index, withLinks({ ...row, xHandle: `rival${id}` }, change));
  }

  if (change.move === "edit") {
    const name = change.by === "person" ? `Rival ${id} by hand` : row.name;
    return rows.with(index, withLinks({ ...row, name }, change));
  }

  const { domain, linkedinUrl } = other;
  const swapped = rows.with(rows.indexOf(other), {
    ...other,
    domain: row.domain,
    linkedinUrl: row.linkedinUrl,
  });

  return row === other ? [...rows] : swapped.with(index, { ...row, domain, linkedinUrl });
}

const START = KEYS.map((key) => ({
  ...NO_COMPETITOR,
  domain: `${key}.example`,
  linkedinUrl: `https://linkedin.com/company/${key}`,
  logoUrl: key,
  name: `Rival ${key}`,
}));

function both(by: Step["by"], move: Move, key: string): Step {
  return { by, key, link: "both", move, row: 0 };
}

const ADDED_BY_BOTH: [number, Step[]] = [
  0,
  [
    both("person", "add", "acme"),
    both("agent", "add", "acme"),
    both("person", "add", "hooli"),
    both("person", "edit", "globex"),
  ],
];

const HIDDEN_BY_THE_LIMIT: [number, Step[]] = [
  MAX_ITEMS - 1,
  [both("person", "add", "vandelay"), both("agent", "add", "wonka"), both("person", "remove", "")],
];

const HIDDEN_BEHIND_MINE: [number, Step[]] = [
  1,
  [
    both("person", "edit", "acme"),
    both("agent", "remove", "acme"),
    both("agent", "add", "acme"),
    both("person", "edit", "acme"),
    { ...both("agent", "add", "acme"), link: "none" },
    both("agent", "swap", "acme"),
  ],
];

const REPLACED_WHILE_SAVING: [number, Step[]] = [
  0,
  [
    both("person", "add", "initech"),
    both("save", "add", "acme"),
    both("person", "edit", "acme"),
    both("save", "add", "acme"),
    both("agent", "remove", "acme"),
    both("agent", "add", "initech"),
  ],
];

const HIDDEN_BY_A_WRONG_LINK: [number, Step[]] = [
  0,
  [
    both("person", "add", "globex"),
    both("agent", "add", "globex"),
    both("person", "correct", "acme"),
  ],
];

const REPLACED_BEHIND_MINE: [number, Step[]] = [
  1,
  [
    both("person", "correct", "acme"),
    both("agent", "remove", "acme"),
    both("agent", "add", "acme"),
    both("person", "correct", "hooli"),
  ],
];

function isListed(rows: readonly Competitor[], row: Competitor): boolean {
  return rows.some(({ name }) => name === row.name) || competitorIndex(rows, row) !== -1;
}

describe("competitors that a person and an agent change at the same time", () => {
  it("are never repeated, lost, brought back or too many", () => {
    fc.assert(
      fc.property(
        fc.nat({ max: MAX_ITEMS - 1 }),
        fc.array(step, { maxLength: 24 }),
        (count, steps) => {
          let stored = storedTargeting({ competitors: START.slice(0, count) });
          let draft: TargetingDraft = EMPTY_TARGETING_DRAFT;
          let sending: { draft: TargetingDraft; rows: Competitor[] } | null = null;
          const own = new Map<string, Competitor>();
          const removed = new Set<string>();
          const replacedRows: Competitor[] = [];
          const shown = () => draftedTargeting(stored, draft).competitors;

          steps.forEach((change, index) => {
            const id = String(index);

            if (change.by === "save") {
              if (sending === null) {
                sending = { draft, rows: shown() };
              } else {
                const { draft: saved, rows } = sending;
                const isSent = saved.values.competitors !== undefined;
                stored = { ...stored, competitors: isSent ? rows : stored.competitors };
                draft = withoutSaved(draft, saved, ["competitors"], stored);
                sending = null;
              }
            } else if (change.by === "agent" && sending === null) {
              const rows = moved(stored.competitors, change, id);
              stored = isAllowed(rows) ? { ...stored, competitors: rows } : stored;
            } else if (change.by === "person") {
              const before = shown();
              const rows = moved(before, change, id);

              if (isAllowed(rows)) {
                draft = withChanges(draft, { competitors: rows }, stored);
                const ids = new Set(rows.map(idOf));
                const gone = before.filter((row) => !ids.has(idOf(row)));
                const storedRows = [...stored.competitors, ...(sending?.rows ?? [])];
                const isStored = (row: Competitor) =>
                  storedRows.some((other) => JSON.stringify(other) === JSON.stringify(row));
                gone.forEach((row) => {
                  removed.add(idOf(row));
                  own.delete(idOf(row));
                });
                rows
                  .filter((row) => !before.includes(row))
                  .forEach((row) => own.set(idOf(row), row));
                replacedRows.push(
                  ...before.filter(
                    (row) => gone.includes(row) || (!rows.includes(row) && isStored(row)),
                  ),
                  ...stored.competitors.filter(
                    (row) => removed.has(idOf(row)) || own.has(idOf(row)),
                  ),
                );
              }
            }

            if (sending === null) {
              draft = withoutUnchanged(draft, stored);
            }

            const rows = shown();
            const ids = rows.map(idOf);

            for (const [known, row] of own) {
              if (
                stored.competitors.some((other) => JSON.stringify(other) === JSON.stringify(row))
              ) {
                own.delete(known);
              }
            }

            expect(UpdateProductBodySchema.shape.competitors.safeParse(rows).success).toBe(true);
            expect(new Set(ids).size).toBe(ids.length);
            expect(rows).toEqual(expect.arrayContaining([...own.values()]));
            expect(ids.filter((known) => removed.has(known))).toEqual([]);

            if (rows.length < MAX_ITEMS) {
              const lost = stored.competitors.filter(
                (row) => !ids.includes(idOf(row)) && !removed.has(idOf(row)),
              );
              expect(
                lost.filter((row) => competitorIndex([...rows, ...replacedRows], row) === -1),
              ).toEqual([]);
            }
          });
        },
      ),
      {
        examples: [ADDED_BY_BOTH, HIDDEN_BY_THE_LIMIT, HIDDEN_BEHIND_MINE, REPLACED_WHILE_SAVING],
        numRuns: 2000,
      },
    );
  });

  it("lose none that is stored under another name when the person corrects a link or handle", () => {
    fc.assert(
      fc.property(
        fc.nat({ max: MAX_ITEMS - 1 }),
        fc.array(
          step.filter(({ by }) => by !== "save"),
          { maxLength: 24 },
        ),
        (count, steps) => {
          let stored = storedTargeting({ competitors: START.slice(0, count) });
          let draft: TargetingDraft = EMPTY_TARGETING_DRAFT;
          const removed = new Set<string>();

          steps.forEach((change, index) => {
            const isAgent = change.by === "agent";
            const before = draftedTargeting(stored, draft).competitors;
            const rows = moved(isAgent ? stored.competitors : before, change, String(index));

            if (!isAllowed(rows)) {
              return;
            }

            if (isAgent) {
              stored = { ...stored, competitors: rows };
              return;
            }

            draft = withChanges(draft, { competitors: rows }, stored);
            before
              .filter(({ name }) => !rows.some((row) => row.name === name))
              .forEach(({ name }) => removed.add(name));
            const after = draftedTargeting(stored, draft).competitors;
            const isCorrection = change.move === "correct" || change.move === "swap";

            if (isCorrection && after.length < MAX_ITEMS) {
              const lost = stored.competitors.filter(
                (row) => isListed(before, row) && !isListed(after, row) && !removed.has(row.name),
              );
              expect(lost).toEqual([]);
            }
          });
        },
      ),
      { examples: [HIDDEN_BY_A_WRONG_LINK, REPLACED_BEHIND_MINE], numRuns: 2000 },
    );
  });
});
