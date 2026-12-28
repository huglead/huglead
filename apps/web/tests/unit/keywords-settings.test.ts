// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import type { KeywordsWithoutRoomDto, ProductDto } from "@huglead/shared/dtos";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeywordsPage } from "../../src/components/organizations/targeting/KeywordsPage";
import { hasUnsavedChanges, unsavedChangesStore } from "../../src/lib/unsaved-changes";
import {
  buttonNamed,
  click,
  groupNamed,
  inputNamed,
  removableNames,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import { storeChanges } from "../support/product-api";
import { productFixture } from "../support/product-fixture";
import { openSettingsPage } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const IDEAS = "POST keyword-suggestions";
const ROOM = "GET keywords-without-room";
const SAVE = "PATCH campaign";
const CHOICE_MS = time.ONE_SECOND;
const QUIET_MS = 2 * time.ONE_MINUTE;
const LONGEST_MS = 10 * time.ONE_MINUTE;
const STARTING_MS = 15 * time.ONE_SECOND + 1;
const NO_ROOM = "no room left";

const PRODUCT = productFixture({
  idealCustomer: "Owners of small studios",
  keywords: ["late invoice", "unpaid work"],
  offer: "Reminds late payers",
  onboardingStep: null,
  status: "ready",
});

const NO_KEYWORDS: ProductDto = { ...PRODUCT, keywords: [] };

const LAPSED = { organization: { accessState: "restricted" } } as const;

type Answers = NonNullable<Parameters<typeof openSettingsPage>[2]>["answers"];

function pageText(): string {
  return document.body.textContent;
}

function isUnsaved(): boolean {
  return hasUnsavedChanges(unsavedChangesStore.getState());
}

function add(keyword: string): void {
  typeInto(inputNamed("Add keyword"), `${keyword},`);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("Keywords", () => {
  it("stores an added and a removed keyword by themselves", async () => {
    const api = await openSettingsPage(KeywordsPage, PRODUCT);
    expect(() => buttonNamed("Save")).toThrow();

    add("cash flow");
    await wait(CHOICE_MS);
    expect(api.saves()).toEqual([{ keywords: ["late invoice", "unpaid work", "cash flow"] }]);
    expect(document.querySelector("section [role='status']")?.textContent).toBe("Saved");

    click(buttonNamed("Remove late invoice"));
    await wait(CHOICE_MS);
    expect(api.stored()?.keywords).toEqual(["unpaid work", "cash flow"]);
  });

  it("keeps a keyword an agent added, and doesn't bring back one it removed", async () => {
    const api = await openSettingsPage(KeywordsPage, PRODUCT);

    api.editElsewhere({ keywords: ["unpaid work", "from an agent"] });
    add("cash flow");
    await wait(CHOICE_MS);

    expect(api.stored()?.keywords).toEqual(["unpaid work", "from an agent", "cash flow"]);
    await wait(time.ONE_MINUTE);
    expect(removableNames()).toEqual(["unpaid work", "from an agent", "cash flow"]);
  });

  it("stays after a failed save, and is stored with Try again", async () => {
    let isDown = true;
    const api = await openSettingsPage(KeywordsPage, PRODUCT, {
      answers: {
        [SAVE]: (...call) => (isDown ? Promise.resolve(undefined) : storeChanges(...call)),
      },
    });
    add("cash flow");
    await wait(CHOICE_MS);
    expect(document.querySelector("[role='alert']")?.textContent).toContain("Couldn't save");
    expect(removableNames()).toContain("cash flow");
    expect(isUnsaved()).toBe(true);

    isDown = false;
    click(buttonNamed("Try again"));
    await wait(0);

    expect(api.stored()?.keywords).toContain("cash flow");
    expect(document.activeElement).toBe(groupNamed("Keywords"));
    expect(isUnsaved()).toBe(false);
  });

  it("stores an added suggestion of an organization that never had any", async () => {
    const product = { ...NO_KEYWORDS, keywordSuggestions: ["late invoice"] };
    const api = await openSettingsPage(KeywordsPage, NO_KEYWORDS, {
      answers: { [IDEAS]: async () => ({ added: 1, product, status: "found" }) },
    });

    click(buttonNamed("Suggest keywords"));
    await wait(0);
    expect(buttonNamed("Suggest more")).toBeDefined();
    click(buttonNamed("Add late invoice"));
    await wait(CHOICE_MS);

    expect(api.saves()).toEqual([{ keywords: ["late invoice"] }]);
  });

  it("asks nothing the plan has to pay for once it lapsed, and still stores", async () => {
    const product = { ...NO_KEYWORDS, keywordSuggestions: ["late invoice"] };
    const api = await openSettingsPage(KeywordsPage, product, LAPSED);
    expect(() => buttonNamed("Suggest more")).toThrow();

    click(buttonNamed("Add late invoice"));
    await wait(LONGEST_MS);

    expect(api.names()).toEqual([SAVE]);
    expect(api.saves()).toEqual([{ keywords: ["late invoice"] }]);
  });

  it("has no empty suggestions to look at once the plan lapsed", async () => {
    await openSettingsPage(KeywordsPage, NO_KEYWORDS, LAPSED);

    expect(pageText()).not.toContain("Suggestions");
  });
});

describe("a keyword that a source has no room for", () => {
  const FULL: KeywordsWithoutRoomDto = [{ keyword: "unpaid work", sources: ["linkedin"] }];

  async function openWithRoom(product = PRODUCT, answers: Answers = {}) {
    let answer: KeywordsWithoutRoomDto = FULL;
    const api = await openSettingsPage(KeywordsPage, product, {
      answers: { ...answers, [ROOM]: () => Promise.resolve(answer) },
    });
    await wait(time.ONE_SECOND);
    await wait(time.ONE_SECOND);

    return {
      ...api,
      answerWith: (next: KeywordsWithoutRoomDto) => (answer = next),
      asked: () => api.names().filter((name) => name === ROOM).length,
    };
  }

  it("is named, and not once the list differs from the stored one", async () => {
    await openWithRoom();
    expect(pageText()).toContain("LinkedIn has no room left for these: unpaid work.");

    click(buttonNamed("Remove late invoice"));

    expect(pageText()).not.toContain(NO_ROOM);
  });

  it("is asked about again once the searches follow the change, and not before", async () => {
    const api = await openWithRoom();
    click(buttonNamed("Remove late invoice"));
    await wait(CHOICE_MS);
    const asked = api.asked();

    await wait(QUIET_MS);
    expect(api.asked()).toBe(asked);
    expect(pageText()).not.toContain(NO_ROOM);

    await wait(STARTING_MS);
    await wait(0);
    expect(api.asked()).toBe(asked + 1);
    expect(pageText()).toContain("LinkedIn has no room left for any of them.");
  });

  it("gives no old answer when it is removed and added again", async () => {
    const api = await openWithRoom();
    click(buttonNamed("Remove unpaid work"));
    await wait(CHOICE_MS);
    add("unpaid work");
    await wait(CHOICE_MS);
    expect(api.stored()).toEqual(PRODUCT);
    const asked = api.asked();
    api.answerWith([]);

    await wait(QUIET_MS);
    expect(pageText()).not.toContain(NO_ROOM);
    expect(api.asked()).toBe(asked);

    await wait(STARTING_MS);
    expect(api.asked()).toBe(asked + 1);
    expect(pageText()).not.toContain(NO_ROOM);
  });

  it("is asked about 10 minutes after the first change at the latest", async () => {
    const api = await openWithRoom();
    api.answerWith([]);
    const asked = api.asked();

    for (let index = 0; index < 6; index += 1) {
      add(`keyword ${String(index)}`);
      await wait(CHOICE_MS);
      expect(api.asked()).toBe(asked);
      await wait(QUIET_MS - time.FIFTEEN_SECONDS);
    }

    await wait(STARTING_MS);
    expect(api.asked()).toBe(asked + 1);
  });

  it("is asked about once more after the wait of a change made elsewhere before", async () => {
    const api = await openWithRoom();
    api.answerWith([]);

    await wait(5 * time.FIFTEEN_SECONDS);
    expect(pageText()).not.toContain(NO_ROOM);
    api.answerWith(FULL);
    await wait(QUIET_MS);

    expect(pageText()).toContain(NO_ROOM);
  });

  it("is not asked about without a keyword, or while the plan has lapsed", async () => {
    const api = await openSettingsPage(KeywordsPage, NO_KEYWORDS);
    const lapsed = await openSettingsPage(KeywordsPage, PRODUCT, LAPSED);
    await wait(LONGEST_MS);

    expect([...api.calls, ...lapsed.calls]).toEqual([]);
  });
});
