interface ListSave {
  // What the person wants, of what is stored right before the save, and what is sent for it.
  mine: readonly string[];
  stored: readonly string[];
  value: readonly string[];
}

function isSame(left: readonly string[], right: readonly string[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

// Follows what a person and another editor do to one list, and tells which of their changes a save
// would undo. With `hasAll` an empty list means "All".
export function watchTwoEditors(start: readonly string[], hasAll: boolean) {
  const added = new Set(start);
  const removed = new Set<string>();
  const byMe = new Set<string>();
  const wrong: string[] = [];
  // Entries that the rules of "All" keep or give up, whatever the two editors did to them.
  const open = new Set<string>();
  // What the other editor chose when the stored list was "All", until the person sees it. When the
  // person chooses something too, only that holds.
  const chosenFromAll = new Set<string>();
  let wasAll = false;

  // Each side removed what the other kept: the person's list stays, as `mine` for what the page
  // knows as `stored`.
  const hear = (mine: readonly string[], stored: readonly string[]) => {
    if (
      hasAll &&
      stored.every((entry) => removed.has(entry) && !mine.includes(entry)) &&
      mine.every((entry) => removed.has(entry))
    ) {
      mine.forEach((entry) => open.add(entry));
    }
  };

  return {
    add: (by: "me" | "them", entry: string) => {
      added.add(entry);

      if (by === "me") {
        byMe.add(entry);
      } else if (hasAll && wasAll) {
        chosenFromAll.add(entry);
      }
    },
    // For a page that merges as soon as it hears of a stored list, which can be older by then.
    hear,
    isMine: (entry: string) => byMe.has(entry),
    left: (stored: readonly string[]) =>
      [...added]
        .filter((entry) => (open.has(entry) ? stored.includes(entry) : !removed.has(entry)))
        .toSorted(),
    remove: (entries: readonly string[]) => entries.forEach((entry) => removed.add(entry)),
    save: ({ mine, stored, value }: ListSave) => {
      hear(mine, stored);

      const dropped = stored.filter((entry) => !value.includes(entry) && !removed.has(entry));
      const revived = value.filter(
        (entry) =>
          !stored.includes(entry) && removed.has(entry) && !byMe.has(entry) && !open.has(entry),
      );

      if (!dropped.every((entry) => chosenFromAll.has(entry))) {
        wrong.push(`dropped ${dropped.join()}`);
      }

      if (revived.length > 0) {
        wrong.push(`brought back ${revived.join()}`);
      }

      if (hasAll && value.length === 0 && mine.length > 0) {
        wrong.push("chose All");
      }

      dropped.forEach((entry) => open.add(entry));
    },
    // Call it after every step.
    see: (shown: readonly string[], stored: readonly string[]) => {
      hear(shown, stored);

      if (stored.length === 0 || isSame(shown, stored)) {
        wasAll = stored.length === 0;
        chosenFromAll.clear();
      }
    },
    wrong,
  };
}
