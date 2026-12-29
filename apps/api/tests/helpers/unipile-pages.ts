import { httpStatus } from "@huglead/shared/constants";

export const ONE_PAGE = ["offset ignored", "offset refused"] as const;

export type PagedBy = "cursor" | "offset" | (typeof ONE_PAGE)[number];

export function pageAt(
  query: URLSearchParams,
  pages: ReadonlyArray<readonly object[]>,
  pagedBy: PagedBy = "cursor",
  total?: number | null,
): Response {
  const cursor = Number(query.get("cursor") ?? "0");
  const offset = Number(query.get("offset") ?? "0");

  if (offset > 0 && pagedBy === "offset refused") {
    return Response.json(
      { object: "Error", type: "api/invalid_parameters" },
      { status: httpStatus.BAD_REQUEST },
    );
  }

  if (pagedBy === "offset ignored" || pagedBy === "offset refused") {
    return Response.json({ data: pages[0] ?? [], total_count: total });
  }

  if (pagedBy === "cursor" && offset === 0) {
    const next = cursor + 1;
    return Response.json({
      data: pages[cursor] ?? [],
      next_cursor: next < pages.length ? String(next) : null,
      total_count: total,
    });
  }

  const after = pages.findIndex((_, page) => pages.slice(0, page).flat().length === offset);
  return Response.json({
    data: pagedBy === "offset" ? (pages[after] ?? []) : [],
    total_count: total,
  });
}
