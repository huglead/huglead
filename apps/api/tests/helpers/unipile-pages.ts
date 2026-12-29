export type PagedBy = "cursor" | "offset";

export function pageAt(
  query: URLSearchParams,
  pages: ReadonlyArray<readonly object[]>,
  pagedBy: PagedBy = "cursor",
) {
  const cursor = Number(query.get("cursor") ?? "0");
  const offset = Number(query.get("offset") ?? "0");

  if (pagedBy === "cursor" && offset === 0) {
    const next = cursor + 1;
    return { data: pages[cursor] ?? [], next_cursor: next < pages.length ? String(next) : null };
  }

  const after = pages.findIndex((_, page) => pages.slice(0, page).flat().length === offset);
  return { data: pagedBy === "offset" ? (pages[after] ?? []) : [] };
}
