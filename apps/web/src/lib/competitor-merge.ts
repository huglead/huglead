import { productLimits } from "@huglead/shared/constants";
import { competitorIndex, type Competitor } from "./competitors";

export interface OpenedCompetitor {
  among: readonly Competitor[];
  stored: Competitor | null;
}

export function openedIndex(
  competitors: readonly Competitor[],
  { among, stored }: OpenedCompetitor,
): number {
  if (stored === null) {
    return -1;
  }

  const index = competitorIndex(competitors, stored);
  const found = competitors[index];

  return found !== undefined && competitorIndex(among, found) === competitorIndex(among, stored)
    ? index
    : competitors.findIndex(
        (known) => known.name === stored.name && competitorIndex(among, known) === -1,
      );
}

function isUnchanged(left: Competitor, right: Competitor): boolean {
  return (
    left.domain === right.domain &&
    left.linkedinUrl === right.linkedinUrl &&
    left.logoUrl === right.logoUrl &&
    left.name === right.name &&
    left.xHandle === right.xHandle
  );
}

export function mergedCompetitors(
  drafted: readonly Competitor[],
  before: readonly Competitor[],
  now: readonly Competitor[],
): Competitor[] {
  const kept = new Map(
    before.map((stored) => [stored, now[openedIndex(now, { among: before, stored })]]),
  );
  const known = new Set(kept.values());
  const added = now.filter((competitor) => !known.has(competitor));
  const own = drafted.filter((row) => !before.some((stored) => isUnchanged(row, stored)));
  const ownRows = new Set(own);
  const rows = drafted.map((row) => {
    const stored = before.find((competitor) => isUnchanged(row, competitor));
    return stored === undefined ? row : kept.get(stored);
  });

  return [...rows, ...added]
    .filter((row) => row !== undefined)
    .filter((row) => ownRows.has(row) || competitorIndex(own, row) === -1)
    .slice(0, productLimits.competitors.MAX_ITEMS);
}
