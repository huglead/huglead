import { productLimits } from "@huglead/shared/constants";
import { competitorIndex, type Competitor } from "./competitors";
import { companyNameKey } from "./legal-forms";
import { mergedRows, type ListEdit, type RowRules } from "./list-merge";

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

function isLikeNamed(left: Competitor, right: Competitor): boolean {
  return companyNameKey(left.name) === companyNameKey(right.name);
}

function likeness(left: Competitor, right: Competitor): number {
  const name = left.name === right.name ? SAME_NAME : isLikeNamed(left, right) ? LIKE_NAME : 0;
  const links = (["domain", "linkedinUrl"] as const).filter(
    (link) => left[link] !== null && left[link] === right[link],
  );
  const shared = name + links.length * SAME_LINK;

  return shared === 0 ? 0 : shared + equalFields(left, right);
}

function matchedRows(
  before: readonly Competitor[],
  now: readonly Competitor[],
): Map<number, number> {
  const pairs = before
    .flatMap((stored, index) =>
      now.map((row, place) => ({ index, place, score: likeness(stored, row) })),
    )
    .filter(({ score }) => score > 0)
    .toSorted((left, right) => right.score - left.score);
  const matches = new Map<number, number>();
  const taken = new Set<number>();

  for (const { index, place } of pairs) {
    if (!matches.has(index) && !taken.has(place)) {
      matches.set(index, place);
      taken.add(place);
    }
  }

  return matches;
}

const COMPETITOR_ROWS: RowRules<Competitor> = {
  isMineFirst: true,
  isRepeat: (row, among) => competitorIndex(among, row) !== -1,
  isUnchanged,
  match: matchedRows,
};

export function openedIndex(
  competitors: readonly Competitor[],
  { among, stored }: OpenedCompetitor,
): number {
  return stored === null ? -1 : (matchedRows(among, competitors).get(among.indexOf(stored)) ?? -1);
}

export function mergedCompetitors(edit: ListEdit<Competitor>): Competitor[] {
  return mergedRows(edit, COMPETITOR_ROWS).slice(0, productLimits.competitors.MAX_ITEMS);
}

export function seenRows(edit: ListEdit<Competitor>, next: readonly Competitor[]): Competitor[] {
  const shown = mergedCompetitors(edit);
  const matches = matchedRows(edit.before, edit.theirs);
  const origins = new Map([...matches].map(([origin, place]) => [place, edit.before[origin]]));
  const isShorter = next.length < shown.length;
  const removed = isShorter ? shown.filter((row) => !next.includes(row)) : [];

  const correctedCover = (row: Competitor): Competitor | undefined => {
    const index = competitorIndex(shown, row);
    const [cover, corrected] = [shown[index], next[index]];
    const isUncovered = !isShorter && competitorIndex(next, row) === -1;

    return isUncovered && cover && corrected && isLikeNamed(cover, corrected) ? cover : undefined;
  };

  return edit.theirs.flatMap((row, place) => {
    const cover = correctedCover(row);
    const seen = shown.includes(row)
      ? row
      : (origins.get(place) ?? removed[competitorIndex(removed, row)]);

    if ([cover, seen].some((known) => known !== undefined && isLikeNamed(known, row))) {
      return [row];
    }

    if (cover !== undefined || seen === undefined) {
      return [];
    }

    return next.some((other) => isUnchanged(other, seen)) ? [] : [seen];
  });
}
