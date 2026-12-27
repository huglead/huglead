import type { Edit, Merge } from "./autosave";
import { valueKey } from "./typed-values";

export type ListEdit<Row> = Omit<Edit<readonly Row[]>, "storedBefore">;

export interface RowRules<Row> {
  // The person's row wins over whatever others did to it, and all of theirs come first.
  // Otherwise the stored list leads, and the person's new entries follow it.
  isMineFirst?: boolean;
  isRepeat: (row: Row, among: readonly Row[]) => boolean;
  isUnchanged: (left: Row, right: Row) => boolean;
  // Where in `now` each row of `before` is, by index and one to one. A row that is gone is left out.
  match: (before: readonly Row[], now: readonly Row[]) => ReadonlyMap<number, number>;
}

export interface TextListRules {
  // Only somebody's choice empties it, never the merge of two filled lists.
  isKeptFilled?: boolean;
  itemsName: string;
  maxItems: number;
  // What there is to choose from, when choosing none of it means "All": a choice of its own, never
  // entries that were removed. Another editor can also store every option, which means the same.
  options?: readonly string[];
}

interface PlacedRow<Row> {
  place: number;
  row: Row;
}

function isSameList<Row>(
  left: readonly Row[],
  right: readonly Row[],
  isUnchanged: RowRules<Row>["isUnchanged"],
): boolean {
  return (
    left.length === right.length &&
    left.every((row, index) => {
      const other = right[index];
      return other !== undefined && isUnchanged(row, other);
    })
  );
}

function isRising(numbers: readonly number[]): boolean {
  return numbers.every((number, index) => number > (numbers[index - 1] ?? -1));
}

export function mergedRows<Row>(
  { before, mine, theirs }: ListEdit<Row>,
  { isMineFirst = false, isRepeat, isUnchanged, match }: RowRules<Row>,
): Row[] {
  if (isSameList(before, mine, isUnchanged)) {
    return [...theirs];
  }

  if (isSameList(before, theirs, isUnchanged)) {
    return [...mine];
  }

  const origins = new Map([...match(before, mine)].map(([origin, index]) => [index, origin]));
  const places = match(before, theirs);
  const known = new Set(places.values());
  const latest = theirs.map((row, place): PlacedRow<Row> => ({ place, row }));
  const added = latest.filter(({ place }) => !known.has(place));
  const held: Row[] = [];

  const hold = (row: Row): PlacedRow<Row> => {
    held.push(row);
    return { place: theirs.length, row };
  };

  const kept = mine.map((row, index): PlacedRow<Row> | undefined => {
    const origin = origins.get(index) ?? -1;
    const stored = before[origin];

    if (stored === undefined) {
      return isMineFirst || !isRepeat(row, theirs)
        ? hold(row)
        : added.find((now) => isRepeat(now.row, [row]));
    }

    const now = latest[places.get(origin) ?? -1];

    if (isUnchanged(row, stored)) {
      return now;
    }

    return isMineFirst ? hold(row) : now && { ...now, row };
  });

  // Somebody may have moved a row to a company that the person added: theirs then stays as it was.
  const nextRepeat = () =>
    kept.findIndex((now) => now && now.place < theirs.length && isRepeat(now.row, held));

  for (let index = nextRepeat(); index !== -1; index = nextRepeat()) {
    kept.splice(index, 1, ...mine.slice(index, index + 1).map(hold));
  }

  // What both sides added is in both parts, as the same object, and counts once.
  const merged = [
    ...new Set([
      ...kept.filter((now) => now !== undefined),
      ...added.filter(({ row }) => !isRepeat(row, held)),
    ]),
  ];
  const isReordered = !isRising(mine.flatMap((_row, index) => origins.get(index) ?? []));

  return (
    isMineFirst || isReordered ? merged : merged.toSorted((left, right) => left.place - right.place)
  ).map(({ row }) => row);
}

function matchedTexts(
  before: readonly string[],
  now: readonly string[],
): ReadonlyMap<number, number> {
  const matches = new Map<number, number>();
  const taken = new Set<number>();
  const pair = (isSame: (left: string, right: string) => boolean) => {
    before.forEach((stored, index) => {
      const place = now.findIndex((text, other) => !taken.has(other) && isSame(stored, text));

      if (place !== -1 && !matches.has(index)) {
        matches.set(index, place);
        taken.add(place);
      }
    });
  };

  pair((left, right) => left === right);
  pair((left, right) => valueKey(left) === valueKey(right));

  return matches;
}

const TEXT_ROWS: RowRules<string> = {
  isRepeat: (text, among) => among.some((other) => valueKey(other) === valueKey(text)),
  isUnchanged: (left, right) => left === right,
  match: matchedTexts,
};

export function textListMerge<Text extends string>({
  options,
  isKeptFilled = options !== undefined,
  itemsName,
  maxItems,
}: Readonly<TextListRules>): Merge<Text[]> {
  return (edit) => {
    const { before, mine, storedBefore, theirs } = edit;
    const merged = mergedRows(edit, TEXT_ROWS);
    const areBothFilled = mine.length > 0 && theirs.length > 0;
    const haveBothLeftAll =
      options !== undefined && areBothFilled && before.length === 0 && storedBefore.length === 0;
    const haveBothChosenAll =
      before.length > 0 && mine.length === 0 && theirs.length === options?.length;
    const isMineFromAll =
      before.length === options?.length && mine.length > 0 && mine.length < before.length;
    const isStillAll = isMineFromAll && theirs.length === 0;
    const isEmptied = isKeptFilled && areBothFilled && merged.length === 0;
    const isMineKept = haveBothLeftAll || haveBothChosenAll || isStillAll || isEmptied;
    const value = isMineKept ? mine : merged;
    const excess = value.length - maxItems;

    return excess > 0
      ? {
          error: `Someone else added ${itemsName}, and only ${String(maxItems)} fit. Remove ${String(excess)} to save.`,
          ok: false,
        }
      : { ok: true, value };
  };
}
