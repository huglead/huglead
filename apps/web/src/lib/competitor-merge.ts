import { productLimits } from "@huglead/shared/constants";
import { competitorIndex, type Competitor } from "./competitors";
import { companyNameKey } from "./legal-forms";

export interface OpenedCompetitor {
  among: readonly Competitor[];
  stored: Competitor | null;
}

const FIELDS = ["domain", "linkedinUrl", "logoUrl", "name", "xHandle"] as const;
const SAME_LINK = 40;
const LIKE_NAME = 90;
const SAME_NAME = 100;

function equalFields(left: Competitor, right: Competitor): number {
  return FIELDS.filter((field) => left[field] === right[field]).length;
}

function isUnchanged(left: Competitor, right: Competitor): boolean {
  return equalFields(left, right) === FIELDS.length;
}

function likeness(left: Competitor, right: Competitor): number {
  const isLikeNamed = companyNameKey(left.name) === companyNameKey(right.name);
  const name = left.name === right.name ? SAME_NAME : isLikeNamed ? LIKE_NAME : 0;
  const links = (["domain", "linkedinUrl"] as const).filter(
    (link) => left[link] !== null && left[link] === right[link],
  );
  const shared = name + links.length * SAME_LINK;

  return shared === 0 ? 0 : shared + equalFields(left, right);
}

function matchedRows(
  before: readonly Competitor[],
  now: readonly Competitor[],
): Map<Competitor, Competitor> {
  const pairs = before
    .flatMap((stored) => now.map((row) => ({ row, score: likeness(stored, row), stored })))
    .filter(({ score }) => score > 0)
    .toSorted((left, right) => right.score - left.score);
  const matches = new Map<Competitor, Competitor>();
  const taken = new Set<Competitor>();

  for (const { row, stored } of pairs) {
    if (!matches.has(stored) && !taken.has(row)) {
      matches.set(stored, row);
      taken.add(row);
    }
  }

  return matches;
}

export function openedIndex(
  competitors: readonly Competitor[],
  { among, stored }: OpenedCompetitor,
): number {
  const row = stored === null ? undefined : matchedRows(among, competitors).get(stored);
  return row === undefined ? -1 : competitors.indexOf(row);
}

function mergedRows(
  drafted: readonly Competitor[],
  before: readonly Competitor[],
  now: readonly Competitor[],
): Competitor[] {
  const matches = matchedRows(before, now);
  const matched = new Set(matches.values());
  const latest = new Map<Competitor, Competitor | undefined>();
  const held: Competitor[] = [];

  for (const row of drafted) {
    const stored = before.find((known) => isUnchanged(row, known));

    if (stored === undefined) {
      held.push(row);
      latest.set(row, row);
    } else {
      latest.set(row, matches.get(stored));
    }
  }

  const isRepeat = (row: Competitor | undefined) =>
    row !== undefined && !held.includes(row) && competitorIndex(held, row) !== -1;

  const nextRepeat = () => drafted.find((row) => isRepeat(latest.get(row)));

  for (let row = nextRepeat(); row !== undefined; row = nextRepeat()) {
    held.push(row);
    latest.set(row, row);
  }

  return [
    ...drafted.map((row) => latest.get(row)),
    ...now.filter((row) => !matched.has(row) && !isRepeat(row)),
  ].filter((row) => row !== undefined);
}

export function mergedCompetitors(
  drafted: readonly Competitor[],
  before: readonly Competitor[],
  now: readonly Competitor[],
): Competitor[] {
  return mergedRows(drafted, before, now).slice(0, productLimits.competitors.MAX_ITEMS);
}

export function withoutCutOff(
  drafted: readonly Competitor[],
  before: readonly Competitor[],
  now: readonly Competitor[],
): Competitor[] {
  const cutOff = new Set(
    mergedRows(drafted, before, now).slice(productLimits.competitors.MAX_ITEMS),
  );

  return now.filter((row) => !cutOff.has(row));
}
