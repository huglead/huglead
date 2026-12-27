// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import type { UpdateProductBody } from "@huglead/shared/validators";
import { hashKey } from "@tanstack/react-query";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Autosave } from "../../src/hooks/useAutosave";
import { useOrganizationProduct } from "../../src/hooks/useOrganizationProduct";
import { useProductField } from "../../src/hooks/useProductField";
import { autosaveWait, type Merge } from "../../src/lib/autosave";
import { buyingEvents } from "../../src/lib/buying-moments";
import { productListMerges } from "../../src/lib/product-lists";
import { storedTargeting } from "../../src/lib/targeting-draft";
import { mount, unmountAll } from "../support/dom";
import { createProductApi, ORGANIZATION_ID, storeChanges } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

// The page hears of a change with the next poll, and React shows it right after.
const POLL_MS = 5 * time.ONE_SECOND + 1;
const READ_MS = 300;
// The page also reads when it opens, and only then starts to poll.
const FIRST_POLL_MS = POLL_MS + 2 * READ_MS;
const PAGE = { href: "/acme/settings/keywords", name: "Keywords" };
const FAILED = "Couldn't save your changes. Please try again.";

// The entries of a list by number: the person and the other editor both know 0 to 2, the person
// adds 3 and the other editor adds 4.
type Numbers = readonly number[];

interface ListEditor {
  change: (entries: Numbers) => void;
  error: string | null;
  shown: Numbers;
}

interface ProductList {
  changes: (entries: Numbers) => UpdateProductBody;
  field: keyof typeof productListMerges;
  stored: (product: ProductDto) => Numbers;
  useEditor: (product: ProductDto) => ListEditor;
}

type Answers = Parameters<typeof createProductApi>[1];

interface PageProps {
  useFields: (product: ProductDto) => void;
}

interface FieldsProps extends PageProps {
  product: ProductDto;
}

let name: Autosave<string>;
let keywords: Autosave<string[]>;
let list: ListEditor;

function useName(product: ProductDto): Autosave<string> {
  return useProductField<string>({
    failedText: FAILED,
    organizationId: ORGANIZATION_ID,
    page: PAGE,
    product,
    read: (stored) => stored.name,
    toChanges: (value) => ({ name: value }),
    waitMs: autosaveWait.text,
  });
}

function useList<Entry>(
  product: ProductDto,
  merge: Merge<Entry[]>,
  read: (product: ProductDto) => Entry[],
  toChanges: (value: Entry[]) => UpdateProductBody,
  waitMs: number | null = autosaveWait.choice,
): Autosave<Entry[]> {
  return useProductField<Entry[]>({
    failedText: FAILED,
    merge,
    organizationId: ORGANIZATION_ID,
    page: PAGE,
    product,
    read,
    toChanges,
    waitMs,
  });
}

function productList<Entry>(
  field: ProductList["field"],
  merge: Merge<Entry[]>,
  read: (product: ProductDto) => Entry[],
  toChanges: (value: Entry[]) => UpdateProductBody,
  entries: readonly NoInfer<Entry>[],
): ProductList {
  const pick = (wanted: Numbers) => wanted.flatMap((index) => entries.slice(index, index + 1));
  const numbersOf = (value: readonly Entry[]) =>
    value.map((entry) => entries.findIndex((known) => hashKey([known]) === hashKey([entry])));

  return {
    changes: (wanted) => toChanges(pick(wanted)),
    field,
    stored: (product) => numbersOf(read(product)),
    useEditor: (product) => {
      const { change, error, value } = useList(product, merge, read, toChanges);
      return { change: (wanted) => change(pick(wanted)), error, shown: numbersOf(value) };
    },
  };
}

const TEXTS = ["Entry one", "Entry two", "Entry three", "Mine", "Theirs"];

const KEYWORDS = productList(
  "keywords",
  productListMerges.keywords,
  (product) => product.keywords,
  (value) => ({ keywords: value }),
  TEXTS,
);

const CHOICES: readonly ProductList[] = [
  productList(
    "targetIndustries",
    productListMerges.targetIndustries,
    (product) => storedTargeting(product).targetIndustries,
    (value) => ({ targetIndustries: value }),
    ["Consulting", "Design", "Education", "Insurance", "Legal"],
  ),
  productList(
    "targetLocations",
    productListMerges.targetLocations,
    (product) => storedTargeting(product).targetLocations,
    (value) => ({ targetLocations: value }),
    ["Canada", "France", "Germany", "Spain", "Sweden"],
  ),
  productList(
    "targetCompanyTypes",
    productListMerges.targetCompanyTypes,
    (product) => storedTargeting(product).targetCompanyTypes,
    (value) => ({ targetCompanyTypes: value }),
    ["Private company", "Public company", "Startup", "Nonprofit", "Government"],
  ),
  productList(
    "targetCompanySizes",
    productListMerges.targetCompanySizes,
    (product) => storedTargeting(product).targetCompanySizes,
    (value) => ({ targetCompanySizes: value }),
    ["1-10", "11-50", "51-200", "201-500", "501-1000"],
  ),
];

const LISTS: readonly ProductList[] = [
  ...CHOICES,
  KEYWORDS,
  productList(
    "targetTitles",
    productListMerges.targetTitles,
    (product) => product.targetTitles,
    (value) => ({ targetTitles: value }),
    TEXTS,
  ),
  productList(
    "exclusions",
    productListMerges.exclusions,
    (product) => product.exclusions,
    (value) => ({ exclusions: value }),
    TEXTS,
  ),
  productList(
    "trackedEvents",
    productListMerges.trackedEvents,
    (product) => storedTargeting(product).trackedEvents,
    (value) => ({ trackedEvents: value }),
    buyingEvents,
  ),
  productList(
    "competitors",
    productListMerges.competitors,
    (product) => product.competitors,
    (value) => ({ competitors: value }),
    TEXTS.map((title) => ({
      domain: `${title.toLowerCase().replaceAll(" ", "-")}.example`,
      linkedinUrl: null,
      logoUrl: null,
      name: title,
      xHandle: null,
    })),
  ),
  productList(
    "keyFeatures",
    productListMerges.keyFeatures,
    (product) => product.keyFeatures,
    (value) => ({ keyFeatures: value }),
    TEXTS,
  ),
  productList(
    "socialProof",
    productListMerges.socialProof,
    (product) => product.socialProof,
    (value) => ({ socialProof: value }),
    TEXTS,
  ),
  productList(
    "painPoints",
    productListMerges.painPoints,
    (product) => product.painPoints,
    (value) => ({ painPoints: value }),
    TEXTS,
  ),
];

function Fields({ product, useFields }: Readonly<FieldsProps>) {
  useFields(product);
  return null;
}

function Page({ useFields }: Readonly<PageProps>) {
  const { data: product = null } = useOrganizationProduct(ORGANIZATION_ID, {
    followsChanges: true,
  });

  return product === null ? null : createElement(Fields, { product, useFields });
}

function openPage(
  product: Partial<ProductDto>,
  useFields: PageProps["useFields"],
  answers: Answers = { "PATCH product": storeChanges },
) {
  const api = createProductApi(productFixture({ status: "ready", ...product }), answers);
  mount(createElement(api.Provider, null, createElement(Page, { useFields })));

  return api;
}

async function openList(
  { changes, stored, useEditor }: ProductList,
  start: Numbers,
  answers?: Answers,
) {
  const api = openPage(
    {},
    (product) => {
      list = useEditor(product);
    },
    answers,
  );
  api.editElsewhere(changes(start));
  await wait(FIRST_POLL_MS);
  expect(list.shown).toEqual(start);

  return {
    editElsewhere: (entries: Numbers) => api.editElsewhere(changes(entries)),
    saves: api.saves,
    stored: () => stored(api.stored() ?? productFixture()).toSorted(),
  };
}

function wait(ms: number): Promise<void> {
  return act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

const SLOW_READ: Answers = {
  "GET product": (_body, _search, stored) =>
    new Promise((resolve) => setTimeout(() => resolve(stored), READ_MS)),
  "PATCH product": storeChanges,
};

describe("a settings page open while another editor changes the product", () => {
  it("keeps the other editor's field A when field B saves itself", async () => {
    const page = openPage({ keywords: ["logo"], name: "Acme" }, (product) => {
      name = useName(product);
    });

    page.editElsewhere({ keywords: ["logo", "from the agent"] });
    act(() => name.change("Acme Inc"));
    await wait(autosaveWait.text);

    expect(page.saves()).toEqual([{ name: "Acme Inc" }]);
    expect(page.stored()).toMatchObject({
      keywords: ["logo", "from the agent"],
      name: "Acme Inc",
    });
  });

  it.each(LISTS)("stores what both sides add to $field", async (field) => {
    const page = await openList(field, [0, 1, 2]);

    page.editElsewhere([0, 1, 2, 4]);
    act(() => list.change([0, 1, 2, 3]));
    await wait(autosaveWait.choice);

    expect(page.stored()).toEqual([0, 1, 2, 3, 4]);
    expect(list.shown.toSorted()).toEqual([0, 1, 2, 3, 4]);
    expect(page.saves()).toHaveLength(1);
  });

  it.each(LISTS)("brings back nothing that either side removed from $field", async (field) => {
    const page = await openList(field, [0, 1, 2]);

    page.editElsewhere([0, 1, 2, 4]);
    act(() => list.change([0, 1]));
    await wait(autosaveWait.choice);
    expect(page.stored(), "I removed one").toEqual([0, 1, 4]);

    page.editElsewhere([0, 4]);
    act(() => list.change([0, 1, 3, 4]));
    await wait(autosaveWait.choice);
    expect(page.stored(), "they removed one").toEqual([0, 3, 4]);
    expect(list.shown.toSorted()).toEqual([0, 3, 4]);
  });

  it.each(LISTS)("sends nothing when $field ends up as it is stored", async (field) => {
    const page = await openList(field, [0, 1]);

    page.editElsewhere([0, 1, 4]);
    act(() => list.change([0, 1, 4]));
    await wait(autosaveWait.choice);
    page.editElsewhere([1, 4]);
    act(() => list.change([1, 4]));
    await wait(autosaveWait.choice);

    expect(page.saves()).toEqual([]);
    expect(list).toMatchObject({ error: null, shown: [1, 4] });
  });
});

describe('"All", which is an empty list and searches everywhere', () => {
  it.each(CHOICES)("never comes out of two narrow lists of $field", async (field) => {
    const page = await openList(field, [0, 1]);

    page.editElsewhere([1]);
    act(() => list.change([0]));
    await wait(autosaveWait.choice);

    expect(page.stored()).toEqual([0]);
  });

  it.each(CHOICES)("stays out when I remove the last of $field and they add one", async (field) => {
    const page = await openList(field, [0]);

    page.editElsewhere([0, 4]);
    act(() => list.change([]));
    await wait(autosaveWait.choice);

    expect(page.stored()).toEqual([4]);
    expect(list.shown).toEqual([4]);
  });

  it.each(CHOICES)("stays out when they choose it for $field and I add one", async (field) => {
    const page = await openList(field, [0]);

    page.editElsewhere([]);
    act(() => list.change([0, 3]));
    await wait(autosaveWait.choice);

    expect(page.stored()).toEqual([3]);
  });

  it.each(CHOICES)("holds when one side chooses it for $field", async (field) => {
    const page = await openList(field, [0, 1]);

    page.editElsewhere([0]);
    act(() => list.change([]));
    await wait(autosaveWait.choice);
    expect(page.stored(), "I chose it").toEqual([]);

    act(() => list.change([2]));
    await wait(autosaveWait.choice);
    expect(page.stored(), "I left it").toEqual([2]);

    page.editElsewhere([]);
    await wait(POLL_MS);
    expect(list.shown, "they chose it").toEqual([]);
  });

  it.each(CHOICES)("gives way to my $field when both sides leave it", async (field) => {
    const page = await openList(field, []);

    page.editElsewhere([4]);
    act(() => list.change([3]));
    await wait(autosaveWait.choice);

    expect(page.stored()).toEqual([3]);
  });
});

describe("a list with no room for what both sides added", () => {
  const eight = Array.from({ length: 8 }, (_item, index) => `keyword ${String(index)}`);
  const REASON = "Someone else added keywords, and only 10 fit. Remove 2 to save.";

  function openKeywords(waitMs?: number) {
    return openPage({ keywords: eight }, (product) => {
      keywords = useList(
        product,
        productListMerges.keywords,
        (stored) => stored.keywords,
        (value) => ({ keywords: value }),
        waitMs,
      );
    });
  }

  it("is not saved, stays on screen with the reason, and is saved once there is room", async () => {
    const page = openKeywords();
    const theirs = [...eight, "agent 1", "agent 2"];
    const mine = [...eight, "mine 1", "mine 2"];

    page.editElsewhere({ keywords: theirs });
    act(() => keywords.change(mine));
    await wait(autosaveWait.choice);
    expect(keywords).toMatchObject({ error: REASON, retry: null, status: "idle", value: mine });
    await wait(4 * POLL_MS);
    expect(keywords).toMatchObject({ error: REASON, value: mine });
    expect(page.saves()).toEqual([]);
    expect(page.stored()).toMatchObject({ keywords: theirs });

    act(() => keywords.change(mine.slice(2)));
    await wait(autosaveWait.choice);

    const both = [...theirs.slice(2), "mine 1", "mine 2"];
    expect(page.saves()).toEqual([{ keywords: both }]);
    expect(keywords).toMatchObject({ error: null, status: "saved", value: both });
  });

  it("is saved by itself when the other editor makes the room", async () => {
    const page = openKeywords();
    page.editElsewhere({ keywords: [...eight, "agent 1", "agent 2"] });
    act(() => keywords.change([...eight, "mine 1", "mine 2"]));
    await wait(autosaveWait.choice);

    page.editElsewhere({ keywords: eight });
    await wait(POLL_MS);

    expect(page.stored()).toMatchObject({ keywords: [...eight, "mine 1", "mine 2"] });
    expect(keywords).toMatchObject({ error: null, status: "saved" });
  });
});

describe("a refresh of the page", () => {
  const typing = () =>
    openPage({ keywords: ["logo"], name: "Acme" }, (product) => {
      name = useName(product);
      keywords = useList(
        product,
        productListMerges.keywords,
        (stored) => stored.keywords,
        (value) => ({ keywords: value }),
        autosaveWait.text,
      );
    });

  it("shows new values in a field nobody touches, and never replaces one being typed in", async () => {
    const page = typing();

    act(() => name.change("Acme I"));
    page.editElsewhere({ keywords: ["logo", "agent"], name: "Agent Inc" });
    await wait(POLL_MS - 1);
    act(() => name.change("Acme In"));
    await wait(1);
    expect([name.value, keywords.value]).toEqual(["Acme In", ["logo", "agent"]]);

    await wait(autosaveWait.text);
    expect(page.stored()).toMatchObject({ name: "Acme In" });
  });

  it("adds nothing to a list being typed in until the user leaves it", async () => {
    const page = typing();

    act(() => keywords.change(["logo", "men"]));
    await wait(autosaveWait.text);
    page.editElsewhere({ keywords: ["logo", "men", "agent"] });
    await wait(POLL_MS);
    expect(keywords.value).toEqual(["logo", "men"]);

    act(() => keywords.change(["logo", "menu"]));
    act(() => keywords.area.onBlur());
    await wait(0);
    expect(page.stored()).toMatchObject({ keywords: ["logo", "agent", "menu"] });
    expect(keywords.value).toEqual(["logo", "agent", "menu"]);
  });
});

describe("an edit while the list is read before a save", () => {
  it.each(CHOICES)("keeps their $field when I replace my only one", async (field) => {
    const page = await openList(field, [0], SLOW_READ);

    page.editElsewhere([0, 4]);
    act(() => list.change([]));
    await wait(autosaveWait.choice + READ_MS / 2);
    act(() => list.change([3]));
    await wait(2 * POLL_MS);

    expect(page.stored()).toEqual([3, 4]);
    expect(list).toMatchObject({ error: null, shown: [3, 4] });
  });

  it("never sends the list without their entry when I take mine back and leave", async () => {
    const page = openPage(
      { keywords: ["logo"] },
      (product) => {
        keywords = useList(
          product,
          productListMerges.keywords,
          (stored) => stored.keywords,
          (value) => ({ keywords: value }),
          autosaveWait.leaving,
        );
      },
      SLOW_READ,
    );
    act(() => keywords.change(["logo", "mine"]));
    page.editElsewhere({ keywords: ["logo", "agent"] });
    await wait(FIRST_POLL_MS);

    act(() => keywords.flush());
    await wait(READ_MS / 2);
    act(() => keywords.change(["logo"]));
    act(() => keywords.area.onBlur());
    await wait(POLL_MS);

    expect(page.saves()).toEqual([
      { keywords: ["logo", "agent", "mine"] },
      { keywords: ["logo", "agent"] },
    ]);
    expect(keywords).toMatchObject({ error: null, value: ["logo", "agent"] });
  });
});

describe("the read right before a list is saved", () => {
  it("fails the save when it fails, with nothing sent and the edit kept to try again", async () => {
    let isDown = false;
    const page = await openList(KEYWORDS, [0], {
      "GET product": (_body, _search, stored) => Promise.resolve(isDown ? undefined : stored),
      "PATCH product": storeChanges,
    });

    isDown = true;
    act(() => list.change([0, 3]));
    await wait(autosaveWait.choice + time.ONE_MINUTE);
    expect(list).toMatchObject({ error: FAILED, shown: [0, 3] });
    expect(page.saves()).toEqual([]);

    isDown = false;
    page.editElsewhere([0, 4]);
    act(() => list.change([0, 3, 2]));
    await wait(autosaveWait.choice);
    expect(page.stored()).toEqual([0, 2, 3, 4]);
  });

  it("also happens when the page is gone by then", async () => {
    const page = await openList(KEYWORDS, [0]);
    page.editElsewhere([0, 4]);
    act(() => list.change([0, 3]));

    act(unmountAll);
    await wait(0);

    expect(page.stored()).toEqual([0, 3, 4]);
  });
});
