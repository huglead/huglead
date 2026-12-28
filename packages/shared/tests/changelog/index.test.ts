import fc from "fast-check";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import {
  changelogCards,
  changelogItems,
  compareChangelogItemsDesc,
  productVersion,
  shownChangelogItems,
  type ChangelogItem,
} from "../../src/changelog/index.js";
import { GITHUB_REPOSITORY_URL } from "../../src/constants/index.js";

const MARKDOWN_LINK_PATTERN = /\]\(([^)]+)\)/g;
const PRICE_ENTRIES: ReadonlySet<string> = new Set(["initial-release", "landing-first-light"]);

function linksIn(body: string): string[] {
  return [...body.matchAll(MARKDOWN_LINK_PATTERN)].map((match) => match[1] ?? "");
}

function makeItem(overrides: Partial<ChangelogItem>): ChangelogItem {
  return {
    id: "sample-entry",
    title: "Sample entry",
    description: "Sample description.",
    version: "0.1.0",
    date: "2026-01-01",
    body: "Sample body.",
    ...overrides,
  };
}

interface EntryKey {
  date: string;
  version: [number, number, number];
}

const entryKey: fc.Arbitrary<EntryKey> = fc.record({
  date: fc
    .date({
      max: new Date("2099-12-31T00:00:00.000Z"),
      min: new Date("2000-01-01T00:00:00.000Z"),
      noInvalidDate: true,
    })
    .map((value) => value.toISOString().slice(0, 10)),
  version: fc.tuple(fc.nat({ max: 30 }), fc.nat({ max: 30 }), fc.nat({ max: 30 })),
});

function itemOf(key: EntryKey, id = "sample-entry"): ChangelogItem {
  return makeItem({ date: key.date, id, version: key.version.join(".") });
}

function newestFirst(a: EntryKey, b: EntryKey): number {
  if (a.date !== b.date) {
    return a.date < b.date ? 1 : -1;
  }

  const index = a.version.findIndex((part, position) => part !== b.version[position]);
  return index === -1 ? 0 : (b.version[index] ?? 0) - (a.version[index] ?? 0);
}

describe("compareChangelogItemsDesc", () => {
  it("orders any two entries newest date first, then highest numeric version first", () => {
    fc.assert(
      fc.property(entryKey, entryKey, (a, b) => {
        expect(Math.sign(compareChangelogItemsDesc(itemOf(a), itemOf(b)))).toBe(
          Math.sign(newestFirst(a, b)),
        );
      }),
    );
  });

  it("sorts any list into the same newest-first order whatever order it starts in", () => {
    fc.assert(
      fc.property(fc.array(entryKey, { maxLength: 12 }), fc.nat(), (keys, rotation) => {
        const items = keys.map((key, index) => itemOf(key, `entry-${index}`));
        const offset = items.length === 0 ? 0 : rotation % items.length;
        const rotated = [...items.slice(offset), ...items.slice(0, offset)];
        const keysOf = (list: ChangelogItem[]) =>
          list.map(({ date, version }) => `${date}@${version}`);

        expect(keysOf(rotated.sort(compareChangelogItemsDesc))).toEqual(
          keysOf([...keys].sort(newestFirst).map((key) => itemOf(key))),
        );
      }),
    );
  });
});

describe("changelogItems", () => {
  it("keeps entry ids unique", () => {
    const ids = changelogItems.map((item) => item.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives every entry a kebab-case id, an ISO date, and a 0.x semver version", () => {
    for (const item of changelogItems) {
      expect(item.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(item.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(item.version).toMatch(/^0\.\d+\.\d+$/);
    }
  });

  it("gives every entry a non-empty title, description, and body", () => {
    for (const item of changelogItems) {
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.description.length).toBeGreaterThan(0);
      expect(item.body.length).toBeGreaterThan(0);
    }
  });

  it("keeps every description a plain-text one-liner", () => {
    for (const item of changelogItems) {
      expect(item.description).not.toContain("\n");
      expect(item.description).not.toMatch(/\]\(/);
    }
  });

  it("is sorted newest-first", () => {
    expect(changelogItems).toEqual([...changelogItems].sort(compareChangelogItemsDesc));
  });

  it("links in the text only to root-relative paths and Huglead's GitHub repository", () => {
    for (const item of changelogItems) {
      for (const href of linksIn(item.body)) {
        if (href !== GITHUB_REPOSITORY_URL) {
          expect(href.startsWith("/")).toBe(true);
          expect(href.startsWith("//")).toBe(false);
        }
      }
    }
  });
});

describe("shownChangelogItems", () => {
  afterEach(() => {
    vi.doUnmock("@huglead/storage-values");
    vi.resetModules();
  });

  it.each([
    ["beta", false],
    ["paid", true],
  ])("shows the entries about the price in the %s stage: %s", async (launchStage, isShown) => {
    vi.resetModules();
    vi.doMock("@huglead/storage-values", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@huglead/storage-values")>()),
      launchStage,
    }));
    const changelog = await import("../../src/changelog/index.js");
    const idsOf = (items: readonly ChangelogItem[]) => items.map(({ id }) => id);

    expect(idsOf(changelog.changelogItems)).toEqual(idsOf(changelogItems));
    expect(idsOf(changelog.shownChangelogItems)).toEqual(
      idsOf(changelogItems).filter((id) => isShown || !PRICE_ENTRIES.has(id)),
    );
  });
});

describe("productVersion", () => {
  it("is the version in the root package.json", () => {
    const manifest: unknown = JSON.parse(
      readFileSync(new URL("../../../../package.json", import.meta.url), "utf8"),
    );

    expect(z.object({ version: z.string() }).parse(manifest).version).toBe(productVersion);
  });
});

describe("changelogCards", () => {
  it("mirrors the newest entries as slim cards with their date", () => {
    expect(changelogCards).toEqual(
      shownChangelogItems
        .slice(0, changelogCards.length)
        .map(({ date, description, id, title }) => ({ date, id, title, description })),
    );
  });

  it("contains at least one card and at most three", () => {
    expect(changelogCards.length).toBeGreaterThan(0);
    expect(changelogCards.length).toBeLessThanOrEqual(3);
  });

  it("never carries an entry body or version", () => {
    for (const card of changelogCards) {
      expect(card).not.toHaveProperty("body");
      expect(card).not.toHaveProperty("version");
    }
  });
});
