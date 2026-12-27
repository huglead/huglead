import { describe, expect, it } from "vitest";
import { leadNeighbours, neighbourPages, NO_NEIGHBOURS } from "../../src/lib/lead-neighbours";

const PAGE_SIZE = 3;

function leads(...ids: string[]) {
  return ids.map((id) => ({ id }));
}

const SHOWN = leads("d", "e", "f");
const PAGE = { list: { leads: SHOWN, page: 2 }, page: 2, shown: SHOWN };

describe("leadNeighbours", () => {
  it("steps to the leads above and below in the list", () => {
    expect(leadNeighbours("e", { ...PAGE, after: undefined, before: undefined })).toEqual({
      next: { leadId: "f", page: 2 },
      previous: { leadId: "d", page: 2 },
    });
  });

  it("steps over the page's edges to the nearest lead of the next page or the one before", () => {
    const pages = { ...PAGE, after: leads("g", "h"), before: leads("a", "b") };

    expect(leadNeighbours("d", pages).previous).toEqual({ leadId: "b", page: 1 });
    expect(leadNeighbours("f", pages).next).toEqual({ leadId: "g", page: 3 });
  });

  it("passes over leads of another page that already stand on this one", () => {
    const pages = { ...PAGE, after: leads("f", "g"), before: leads("c", "d") };

    expect(leadNeighbours("d", pages).previous?.leadId).toBe("c");
    expect(leadNeighbours("f", pages).next?.leadId).toBe("g");
  });

  it("steps back from what is left of an empty page to the page that is the last one now", () => {
    const shown = [...SHOWN, ...leads("g", "h")];
    const pages = { ...PAGE, after: undefined, before: undefined, page: 3, shown };

    expect(leadNeighbours("g", pages)).toEqual({
      next: { leadId: "h", page: 3 },
      previous: { leadId: "f", page: 2 },
    });
    expect(leadNeighbours("h", pages).next).toBeNull();
  });

  it("has nowhere to go at the ends, before a page is there, or outside of the list", () => {
    const pages = { ...PAGE, after: undefined, before: undefined };

    expect(leadNeighbours("d", pages).previous).toBeNull();
    expect(leadNeighbours("f", pages).next).toBeNull();
    expect(leadNeighbours("elsewhere", pages)).toEqual(NO_NEIGHBOURS);
  });
});

describe("neighbourPages", () => {
  const list = { page: 2, pageSize: PAGE_SIZE, total: 9 };

  it.each([
    ["d", { after: false, before: true }],
    ["e", { after: false, before: false }],
    ["f", { after: true, before: false }],
    ["elsewhere", { after: false, before: false }],
    [null, { after: false, before: false }],
  ])("needs for %s: %o", (leadId, needed) => {
    expect(neighbourPages(leadId, SHOWN, list)).toEqual(needed);
  });

  it("needs no page beyond the ends of the list", () => {
    expect(neighbourPages("d", SHOWN, { ...list, page: 1 }).before).toBe(false);
    expect(neighbourPages("f", SHOWN, { ...list, page: 3 }).after).toBe(false);
  });
});
