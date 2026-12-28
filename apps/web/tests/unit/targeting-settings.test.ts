// @vitest-environment happy-dom
import { targetLocations, time } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import type { UpdateProductBody } from "@huglead/shared/validators";
import { act, type ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompetitorsPage } from "../../src/components/organizations/targeting/CompetitorsPage";
import { KeywordsPage } from "../../src/components/organizations/targeting/KeywordsPage";
import { SignalsPage } from "../../src/components/organizations/targeting/SignalsPage";
import { TargetingPage } from "../../src/components/organizations/targeting/TargetingPage";
import { NO_COMPETITOR } from "../../src/lib/competitors";
import { finishSaves, hasUnsavedChanges, unsavedChangesStore } from "../../src/lib/unsaved-changes";
import {
  buttonNamed,
  click,
  clickWithMouse,
  groupNamed,
  inputNamed,
  leaveWindow,
  press,
  removableNames,
  switchNamed,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import { refusal, storeChanges } from "../support/product-api";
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

const toastError = vi.hoisted(() => vi.fn<(text: string) => void>());

vi.mock("sonner", () => ({ toast: { error: toastError } }));

const ASK = "POST targeting-draft";
const SAVE = "PATCH campaign";
const SUGGEST = "Suggest from my profile";
const CHOICE_MS = time.ONE_SECOND;
const SLOW_MS = 300;
const POLL_MS = 5 * time.ONE_SECOND + 1;

const PRODUCT = productFixture({
  idealCustomer: "Owners of small studios",
  name: "Acme",
  offer: "Reminds late payers",
  onboardingStep: null,
  status: "ready",
  trackedEvents: ["funding"],
  website: "https://acme.example",
});

const TARGETED: ProductDto = { ...PRODUCT, targetTitles: ["Owner"] };

const DRAFT = {
  targetCompanySizes: ["1-10"],
  targetCompanyTypes: [],
  targetIndustries: ["Design"],
  targetLocations: ["Ireland"],
  targetTitles: ["Studio owner"],
};

const KEPT = "Fields changed meanwhile stay as they are.";

const NO_TARGETS = {
  targetCompanySizes: [],
  targetCompanyTypes: [],
  targetIndustries: [],
  targetLocations: [],
  targetTitles: [],
};

type Api = Awaited<ReturnType<typeof openSettingsPage>>;
type Answers = NonNullable<Parameters<typeof openSettingsPage>[2]>["answers"];

const SUGGESTS: Answers = { [ASK]: () => Promise.resolve({ draft: DRAFT, status: "written" }) };

function later(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pageText(): string {
  return document.body.textContent;
}

function visibleText(field: string): string {
  const seen = document.createElement("div");
  seen.innerHTML = groupNamed(field).innerHTML;
  seen.querySelectorAll(".sr-only").forEach((hidden) => hidden.remove());

  return seen.textContent;
}

function statusOf(field: string): string {
  return groupNamed(field).querySelector('[data-group-label] [role="status"]')?.textContent ?? "";
}

function isUnsaved(): boolean {
  return hasUnsavedChanges(unsavedChangesStore.getState());
}

function areFieldsLocked(): boolean {
  return document.querySelector("fieldset")?.disabled ?? false;
}

function sentFields(api: Api): string[] {
  return api.saves().map((body) => Object.keys(body ?? {}).join());
}

async function choose(field: string, search: string): Promise<void> {
  click(buttonNamed(field));
  await wait(0);
  typeInto(
    inputNamed(field === "Add industry" ? "Search industries" : "Search countries and regions"),
    search,
  );
  press("Enter");
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("a burst of clicks on Targeting", () => {
  async function clickThrough(names: readonly string[]) {
    let running = 0;
    let most = 0;
    const api = await openSettingsPage(TargetingPage, TARGETED, {
      answers: {
        [SAVE]: async (...call) => {
          running += 1;
          most = Math.max(most, running);
          await later(SLOW_MS);
          running -= 1;
          return storeChanges(...call);
        },
      },
    });

    for (const name of names) {
      await clickWithMouse(buttonNamed(name));
      await wait(100);
    }

    await wait(10 * time.ONE_SECOND);
    expect(isUnsaved()).toBe(false);

    return { api, most };
  }

  it("sends one request per field that was left, and ends with the final value", async () => {
    const { api, most } = await clickThrough([
      "1\u201310",
      "11\u201350",
      "51\u2013200",
      "1\u201310",
      "Startup",
      "Nonprofit",
      "Startup",
      "201\u2013500",
      "11\u201350",
      "51\u2013200",
    ]);

    expect(api.saves()).toEqual([
      { targetCompanySizes: ["11-50", "51-200"] },
      { targetCompanyTypes: ["Nonprofit"] },
      { targetCompanySizes: ["201-500"] },
    ]);
    expect(api.stored()).toEqual({
      ...TARGETED,
      targetCompanySizes: ["201-500"],
      targetCompanyTypes: ["Nonprofit"],
    });
    expect(most).toBe(1);
  });

  it("still sends one at a time when every click is in another field", async () => {
    const { api, most } = await clickThrough([
      "1\u201310",
      "Startup",
      "11\u201350",
      "Nonprofit",
      "1\u201310",
      "Startup",
      "51\u2013200",
      "Nonprofit",
      "11\u201350",
      "Startup",
    ]);

    expect(api.stored()).toEqual({
      ...TARGETED,
      targetCompanySizes: ["51-200"],
      targetCompanyTypes: ["Startup"],
    });
    expect(most).toBe(1);
    expect(api.saves().length).toBeLessThan(10);
    expect(new Set(sentFields(api))).toEqual(new Set(["targetCompanySizes", "targetCompanyTypes"]));
  });

  it("sends ten clicks in one field as one request", async () => {
    const api = await openSettingsPage(TargetingPage, TARGETED);

    for (let index = 0; index < 5; index += 1) {
      await clickWithMouse(buttonNamed("1\u201310"));
      await clickWithMouse(buttonNamed("11\u201350"));
    }

    await wait(CHOICE_MS);

    expect(api.saves()).toEqual([{ targetCompanySizes: ["1-10", "11-50"] }]);
  });

  it("sends nothing at all for a change that is undone before the wait ends", async () => {
    const api = await openSettingsPage(TargetingPage, TARGETED);
    const { count: readsBefore } = api.reads;

    click(buttonNamed("Startup"));
    await wait(CHOICE_MS - 1);
    click(buttonNamed("Startup"));
    click(buttonNamed("Remove Owner"));
    await wait(CHOICE_MS - 1);
    typeInto(inputNamed("Add job title"), "Owner,");
    await wait(2 * CHOICE_MS);

    expect(api.reads.count).toBe(readsBefore);
    await wait(time.ONE_MINUTE);
    expect(api.calls).toEqual([]);
  });
});

describe("a change on Targeting", () => {
  it.each<[string, () => Promise<void> | void, UpdateProductBody]>([
    [
      "Job titles",
      () => {
        typeInto(inputNamed("Add job title"), "Chef");
        press("Enter");
      },
      { targetTitles: ["Owner", "Chef"] },
    ],
    ["Industries", () => choose("Add industry", "Desi"), { targetIndustries: ["Design"] }],
    ["Locations", () => choose("Add location", "Irela"), { targetLocations: ["Ireland"] }],
    ["Company types", () => click(buttonNamed("Startup")), { targetCompanyTypes: ["Startup"] }],
    [
      "Company sizes, employees",
      () => click(buttonNamed("1\u201310")),
      { targetCompanySizes: ["1-10"] },
    ],
    [
      "Companies and words",
      () => {
        typeInto(inputNamed("Add company or word"), "Agencies");
        press("Enter");
      },
      { exclusions: ["Agencies"] },
    ],
  ])("to %s is stored by itself, and says so there", async (field, change, stored) => {
    const api = await openSettingsPage(TargetingPage, TARGETED);
    expect(() => buttonNamed("Save")).toThrow();

    await change();
    await wait(0);
    expect(statusOf(field)).toBe("Saving\u2026");
    expect(api.saves()).toEqual([]);

    await wait(CHOICE_MS);
    expect(api.saves()).toEqual([stored]);
    expect(statusOf(field)).toBe("Saved");
    await wait(4 * time.ONE_SECOND);
    expect(pageText()).not.toContain("Saved");
  });

  it("stays after a failed save with the reason, and is saved with Try again", async () => {
    let isDown = true;
    const api = await openSettingsPage(TargetingPage, TARGETED, {
      answers: {
        [SAVE]: (...call) => (isDown ? Promise.resolve(undefined) : storeChanges(...call)),
      },
    });

    click(buttonNamed("Remove Owner"));
    act(() => buttonNamed("Startup").focus());
    await wait(0);

    const titles = groupNamed("Job titles");
    expect(titles.textContent).toContain("Couldn't save your changes. Please try again.");
    expect(document.activeElement, "nothing takes the focus away").toBe(buttonNamed("Startup"));
    expect(removableNames()).toEqual([]);
    expect(isUnsaved()).toBe(true);

    isDown = false;
    click(buttonNamed("Try again", titles));
    expect(document.activeElement).toBe(titles);
    await wait(0);
    expect(api.stored()).toEqual(PRODUCT);
    expect(isUnsaved()).toBe(false);
  });

  it("is sent when the page is left right after it, and a failure then is told elsewhere", async () => {
    const api = await openSettingsPage(TargetingPage, TARGETED);
    click(buttonNamed("Startup"));
    unmountAll();
    await wait(0);
    expect(api.saves()).toEqual([{ targetCompanyTypes: ["Startup"] }]);
    expect(toastError).not.toHaveBeenCalled();

    await openSettingsPage(TargetingPage, TARGETED, {
      answers: { [SAVE]: () => Promise.resolve(refusal("No")) },
    });
    click(buttonNamed("Startup"));
    unmountAll();
    await wait(0);
    expect(toastError.mock.calls.map(([text]) => text)).toEqual([
      "Your last change on Targeting wasn't saved.",
    ]);
  });

  it("is tried again and told elsewhere when it failed while the page was being left", async () => {
    const api = await openSettingsPage(TargetingPage, TARGETED, {
      answers: { [SAVE]: () => Promise.resolve(undefined) },
    });
    await clickWithMouse(buttonNamed("Startup"));
    await clickWithMouse(document.body);
    expect(groupNamed("Company types").textContent).toContain("Try again");
    expect(toastError).not.toHaveBeenCalled();

    unmountAll();
    await wait(0);

    expect(api.saves()).toHaveLength(2);
    expect(toastError.mock.calls.map(([text]) => text)).toEqual([
      "Your last change on Targeting wasn't saved.",
    ]);
  });
});

describe.each<[string, ComponentType, keyof UpdateProductBody, string]>([
  ["job title", TargetingPage, "targetTitles", "Ch"],
  ["company or word", TargetingPage, "exclusions", "Age"],
  ["keyword", KeywordsPage, "keywords", "late inv"],
])("a half-typed %s", (itemName, page, field, text) => {
  const input = () => inputNamed(`Add ${itemName}`);

  it("is never stored, whatever happens while it is being typed", async () => {
    const api = await openSettingsPage(page, PRODUCT);
    typeInto(input(), text);

    await wait(time.ONE_MINUTE);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await leaveWindow();
    await wait(time.ONE_MINUTE);

    expect(api.saves()).toEqual([]);
    expect(input().value).toBe(text);
    vi.restoreAllMocks();
  });

  it("is stored once it is added, by leaving the field or the page too", async () => {
    const api = await openSettingsPage(page, PRODUCT);
    typeInto(input(), text);
    expect(isUnsaved()).toBe(false);
    await clickWithMouse(document.body);
    await wait(CHOICE_MS);
    expect(api.saves()).toEqual([{ [field]: [text] }]);

    typeInto(input(), "Second");
    unmountAll();
    await wait(0);
    expect(api.saves().slice(1)).toEqual([{ [field]: [text, "Second"] }]);
  });

  it("is stored before the user signs out", async () => {
    const api = await openSettingsPage(page, PRODUCT);
    typeInto(input(), text);

    let isStored = false;
    await act(async () => {
      const saving = finishSaves();
      await vi.advanceTimersByTimeAsync(0);
      isStored = await saving;
    });

    expect(isStored).toBe(true);
    expect(api.saves()).toEqual([{ [field]: [text] }]);
  });
});

describe("typed text that can't be added", () => {
  it("is asked about while it has no word in it, and is never stored", async () => {
    const api = await openSettingsPage(KeywordsPage, PRODUCT);
    typeInto(inputNamed("Add keyword"), "?!");
    expect(isUnsaved()).toBe(true);

    unmountAll();
    await wait(time.ONE_MINUTE);

    expect(api.saves()).toEqual([]);
    expect(isUnsaved()).toBe(false);
  });

  it("is asked about while the list is full, and what fits is stored", async () => {
    const nine = Array.from({ length: 9 }, (_, index) => `Title ${String(index)}`);
    const api = await openSettingsPage(TargetingPage, { ...PRODUCT, targetTitles: nine });

    typeInto(inputNamed("Add job title"), "Chef, Baker, ");
    await wait(CHOICE_MS);
    expect(api.saves()).toEqual([{ targetTitles: [...nine, "Chef"] }]);
    expect(inputNamed("Add job title").value).toBe("Baker");
    expect(isUnsaved()).toBe(true);

    unmountAll();
    await wait(time.ONE_MINUTE);
    expect(api.saves()).toHaveLength(1);
  });
});

describe("a full list", () => {
  const TITLES = Array.from({ length: 10 }, (_, index) => `Title ${String(index)}`);

  it("says why nothing can be added, also next to a failed save", async () => {
    const product = {
      ...PRODUCT,
      targetLocations: targetLocations.slice(0, 19),
      targetTitles: TITLES.slice(0, 9),
    };
    await openSettingsPage(TargetingPage, product, {
      answers: { [SAVE]: () => Promise.resolve(undefined) },
    });

    typeInto(inputNamed("Add job title"), "Chef, Baker");
    press("Enter");
    click(buttonNamed("Add location"));
    await wait(0);
    press("Enter");
    await clickWithMouse(document.body);

    for (const [field, limit] of [
      ["Job titles", 10],
      ["Locations", 20],
    ] as const) {
      expect(visibleText(field)).toContain("Try again");
      expect(visibleText(field)).toContain(`${String(limit)} is the most you can add.`);
    }

    expect(inputNamed("Add job title").value).toBe("Baker");
  });
});

describe("somebody else on the same page", () => {
  it.each<[string, UpdateProductBody, UpdateProductBody, () => void]>([
    [
      "adds a title while I add one",
      { targetTitles: ["Owner", "Theirs"] },
      { targetTitles: ["Owner", "Theirs", "Mine"] },
      () => typeInto(inputNamed("Add job title"), "Mine,"),
    ],
    [
      "removes the title I leave alone",
      { targetTitles: [] },
      { targetTitles: ["Mine"] },
      () => typeInto(inputNamed("Add job title"), "Mine,"),
    ],
    [
      "adds a location while I go back to all",
      { targetLocations: ["Ireland", "Spain"] },
      { targetLocations: ["Spain"] },
      () => click(buttonNamed("All locations")),
    ],
    [
      "changes another field",
      { exclusions: ["Agencies"] },
      { exclusions: ["Agencies"], targetCompanyTypes: ["Startup"] },
      () => click(buttonNamed("Startup")),
    ],
  ])("%s, and both are kept", async (_case, theirs, stored, change) => {
    const product = { ...TARGETED, targetLocations: ["Ireland"] };
    const api = await openSettingsPage(TargetingPage, product);

    api.editElsewhere(theirs);
    change();
    await wait(CHOICE_MS);

    expect(api.stored()).toEqual({ ...product, ...stored });
    expect(api.saves()).toHaveLength(1);
  });

  it("stores the same thing first, and then nothing is sent", async () => {
    const api = await openSettingsPage(TargetingPage, TARGETED);

    api.editElsewhere({ targetCompanyTypes: ["Startup"] });
    click(buttonNamed("Startup"));
    await wait(CHOICE_MS);

    expect(api.saves()).toEqual([]);
    expect(statusOf("Company types")).toBe("Saved");
  });

  it("leaves no room for mine, which stays with the reason and is not saved", async () => {
    const places = targetLocations.filter((place) => !["Ireland", "Spain"].includes(place));
    const product = { ...TARGETED, targetLocations: places.slice(0, 19) };
    const api = await openSettingsPage(TargetingPage, product);

    await choose("Add location", "Irela");
    api.editElsewhere({ targetLocations: [...product.targetLocations, "Spain"] });
    await wait(CHOICE_MS);

    const locations = groupNamed("Locations");
    expect(api.saves()).toEqual([]);
    expect(locations.textContent).toContain(
      "Someone else added locations, and only 20 fit. Remove 1 to save.",
    );
    expect(visibleText("Locations"), "says it once").not.toContain("is the most you can add");
    expect(removableNames(locations)).toContain("Ireland");
    expect(isUnsaved()).toBe(true);

    click(buttonNamed(`Remove ${removableNames(locations)[0] ?? ""}`));
    await wait(CHOICE_MS);
    expect(api.stored()?.targetLocations).toEqual(
      expect.arrayContaining([...product.targetLocations.slice(1), "Ireland", "Spain"]),
    );
    expect(isUnsaved()).toBe(false);
  });
});

describe("a suggestion of who to look for", () => {
  function askedLater() {
    let resolveAsk: (answer: unknown) => void = () => undefined;

    return {
      answer: () => {
        resolveAsk({ draft: DRAFT, status: "written" });
        return wait(0);
      },
      answers: { [ASK]: () => new Promise((resolve) => (resolveAsk = resolve)) },
    };
  }

  async function takeSuggestion(answers: Answers = SUGGESTS, saveMs = 0): Promise<Api> {
    const api = await openSettingsPage(TargetingPage, PRODUCT, { answers, saveMs });
    click(buttonNamed(SUGGEST));
    await wait(0);

    return api;
  }

  it("is offered while nothing is chosen, and asks for nothing by itself", async () => {
    const api = await openSettingsPage(TargetingPage, PRODUCT);
    expect(pageText()).toContain("looks for everyone who shows a need");

    click(buttonNamed("Startup"));
    expect(() => buttonNamed(SUGGEST)).toThrow();
    click(buttonNamed("Startup"));
    expect(buttonNamed(SUGGEST)).toBeDefined();

    await wait(time.ONE_MINUTE);
    expect(api.calls).toEqual([]);
  });

  it("is stored at once, one field per request, and is taken back with Undo", async () => {
    const { answer, answers } = askedLater();
    const api = await openSettingsPage(TargetingPage, PRODUCT, { answers });
    click(buttonNamed(SUGGEST));
    await wait(0);
    expect(pageText()).toContain("Reading your profile");
    expect(areFieldsLocked()).toBe(true);

    await answer();

    expect(api.saves()).toEqual([
      { targetTitles: ["Studio owner"] },
      { targetIndustries: ["Design"] },
      { targetLocations: ["Ireland"] },
      { targetCompanySizes: ["1-10"] },
    ]);
    expect(api.stored()).toEqual({ ...PRODUCT, ...DRAFT });
    await wait(time.ONE_MINUTE);
    expect(pageText()).toContain("Suggested from your profile and saved.");

    click(buttonNamed("Undo"));
    await wait(0);
    expect(api.stored()).toEqual(PRODUCT);
    expect(removableNames()).toEqual([]);
    expect(buttonNamed(SUGGEST)).toBeDefined();
  });

  it("leaves alone a title that was typed right before asking, and so does Undo", async () => {
    const { answer, answers } = askedLater();
    const api = await openSettingsPage(TargetingPage, PRODUCT, { answers });
    typeInto(inputNamed("Add job title"), "Baker");
    await clickWithMouse(buttonNamed(SUGGEST));
    await wait(CHOICE_MS);
    expect(api.stored()?.targetTitles).toEqual(["Baker"]);

    await answer();

    expect(api.stored()).toEqual({ ...PRODUCT, ...DRAFT, targetTitles: ["Baker"] });
    expect(pageText()).toContain(`Suggested from your profile and saved. ${KEPT}`);
    click(buttonNamed("Undo"));
    await wait(0);
    expect(api.stored()).toEqual({ ...PRODUCT, targetTitles: ["Baker"] });
  });

  it("fills in a field that the user emptied right before asking, once that is stored", async () => {
    const api = await openSettingsPage(TargetingPage, TARGETED, {
      answers: SUGGESTS,
      saveMs: SLOW_MS,
    });
    click(buttonNamed("Remove Owner"));

    await clickWithMouse(buttonNamed(SUGGEST));
    await wait(time.ONE_MINUTE);

    expect(api.saves().slice(0, 2)).toEqual([
      { targetTitles: [] },
      { targetTitles: ["Studio owner"] },
    ]);
    expect(api.stored()).toEqual({ ...PRODUCT, ...DRAFT });
    expect(removableNames()).toEqual(["Studio owner", "Design", "Ireland"]);
  });

  it("is asked for only once the ideal customer that was typed right before is stored", async () => {
    const readFrom: (string | undefined)[] = [];
    await openSettingsPage(TargetingPage, PRODUCT, {
      answers: {
        [ASK]: (_body, _search, stored) => {
          readFrom.push(stored?.idealCustomer);
          return Promise.resolve({ draft: DRAFT, status: "written" });
        },
      },
      saveMs: SLOW_MS,
    });

    typeInto(document.querySelector("textarea") ?? expect.fail(), "Clinics with two chairs");
    click(buttonNamed(SUGGEST));
    await wait(time.ONE_MINUTE);

    expect(readFrom).toEqual(["Clinics with two chairs"]);
  });

  it("does not touch a field whose own change could not be saved", async () => {
    let isDown = true;
    const { answer, answers } = askedLater();
    const api = await openSettingsPage(TargetingPage, TARGETED, {
      answers: {
        ...answers,
        [SAVE]: (...call) => (isDown ? Promise.resolve(undefined) : storeChanges(...call)),
      },
    });
    await clickWithMouse(buttonNamed("Remove Owner"));
    await clickWithMouse(buttonNamed(SUGGEST));
    isDown = false;

    await answer();
    expect(api.stored()).toEqual({ ...TARGETED, ...DRAFT, targetTitles: ["Owner"] });
    expect(pageText()).toContain(KEPT);

    click(buttonNamed("Try again", groupNamed("Job titles")));
    await wait(0);
    expect(api.stored()).toEqual({ ...PRODUCT, ...DRAFT, targetTitles: [] });
  });

  describe.each<[string, number]>([
    ["and the page has heard of it", POLL_MS],
    ["and the page has not heard of it yet", 0],
  ])("while somebody else chose too, %s", (_case, heardMs) => {
    const THEIRS = {
      targetCompanyTypes: ["Startup"],
      targetLocations: ["Germany"],
      targetTitles: ["CTO"],
    } satisfies UpdateProductBody;

    async function chooseMeanwhile(theirs: UpdateProductBody): Promise<Api> {
      const { answer, answers } = askedLater();
      const api = await openSettingsPage(TargetingPage, PRODUCT, { answers });
      click(buttonNamed(SUGGEST));
      await wait(0);
      api.editElsewhere(theirs);
      await wait(heardMs);
      await answer();

      return api;
    }

    it("fills only what is empty, says so, and takes back only that", async () => {
      const api = await chooseMeanwhile(THEIRS);

      expect(api.saves()).toEqual([
        { targetIndustries: ["Design"] },
        { targetCompanySizes: ["1-10"] },
      ]);
      expect(api.stored()).toEqual({ ...PRODUCT, ...DRAFT, ...THEIRS });
      await wait(time.ONE_MINUTE);
      expect(removableNames()).toEqual(["CTO", "Design", "Germany"]);
      expect(pageText()).toContain(`Suggested from your profile and saved. ${KEPT}`);

      click(buttonNamed("Undo"));
      await wait(0);
      expect(api.stored()).toEqual({ ...PRODUCT, ...THEIRS });
      expect(removableNames()).toEqual(["CTO", "Germany"]);
      expect(pageText()).not.toContain(KEPT);
    });

    it("says nothing of a field that it had no suggestion for", async () => {
      const api = await chooseMeanwhile({ targetCompanyTypes: ["Startup"] });
      await wait(time.ONE_MINUTE);

      expect(pageText()).toContain("Suggested from your profile and saved.");
      expect(pageText()).not.toContain(KEPT);
      click(buttonNamed("Undo"));
      await wait(0);
      expect(api.stored()).toEqual({ ...PRODUCT, targetCompanyTypes: ["Startup"] });
    });

    it("stores nothing when every field is taken, and says that until a target changes", async () => {
      const theirs = {
        ...THEIRS,
        targetCompanySizes: ["11-50"],
        targetIndustries: ["Insurance"],
      } satisfies UpdateProductBody;
      const api = await chooseMeanwhile(theirs);
      await wait(time.ONE_MINUTE);

      expect(api.saves()).toEqual([]);
      expect(api.stored()).toEqual({ ...PRODUCT, ...theirs });
      expect(pageText()).toContain(`Nothing was filled in. ${KEPT}`);
      expect(pageText()).not.toContain("Suggested from your profile");
      expect(() => buttonNamed("Undo")).toThrow();

      click(buttonNamed("Remove CTO"));
      expect(pageText()).not.toContain(KEPT);
    });
  });

  it("gives way also when it is saved only after the page was left", async () => {
    const api = await takeSuggestion(SUGGESTS, SLOW_MS);

    api.editElsewhere({ targetLocations: ["Germany"] });
    unmountAll();
    await wait(time.ONE_MINUTE);

    expect(api.stored()).toEqual({ ...PRODUCT, ...DRAFT, targetLocations: ["Germany"] });
    expect(toastError).not.toHaveBeenCalled();
  });

  it("gives way on Try again to what somebody chose since it failed", async () => {
    let isDown = true;
    const api = await takeSuggestion({
      ...SUGGESTS,
      [SAVE]: (...call) => (isDown ? Promise.resolve(undefined) : storeChanges(...call)),
    });
    expect(groupNamed("Company sizes, employees").textContent).toContain("Try again");

    isDown = false;
    api.editElsewhere({ targetCompanySizes: ["11-50"] });
    click(buttonNamed("Try again", groupNamed("Company sizes, employees")));
    await wait(0);

    expect(api.stored()).toEqual({ ...PRODUCT, targetCompanySizes: ["11-50"] });
    expect(buttonNamed("11\u201350").getAttribute("aria-pressed")).toBe("true");
    expect(groupNamed("Company sizes, employees").textContent).not.toContain("Try again");
  });

  it("takes back only its own entries from a list that somebody else added to since", async () => {
    const api = await takeSuggestion();
    api.editElsewhere({
      targetCompanySizes: ["1-10", "11-50"],
      targetTitles: ["Studio owner", "Chef"],
    });

    click(buttonNamed("Undo"));
    await wait(0);

    expect(api.stored()).toEqual({
      ...PRODUCT,
      targetCompanySizes: ["11-50"],
      targetTitles: ["Chef"],
    });
  });

  it("is taken back before it is all stored without a trace, and leaves theirs", async () => {
    const api = await takeSuggestion(SUGGESTS, SLOW_MS);
    api.editElsewhere({ targetIndustries: ["Insurance"] });
    await wait(SLOW_MS + 1);
    expect(pageText()).toContain("Suggested from your profile.");

    click(buttonNamed("Undo"));
    await wait(time.ONE_MINUTE);

    expect(api.stored()).toEqual({ ...PRODUCT, targetIndustries: ["Insurance"] });
    expect(removableNames()).toEqual(["Insurance"]);
  });

  it.each<[string, (api: Api) => Promise<void> | void]>([
    ["the user changes a target", () => click(buttonNamed("Remove Design"))],
    [
      "somebody else changes one",
      (api) => {
        api.editElsewhere({ targetTitles: ["Studio owner", "Chef"] });
        return wait(POLL_MS);
      },
    ],
  ])("can't be taken back any more once %s", async (_case, change) => {
    const api = await takeSuggestion();
    expect(buttonNamed("Undo")).toBeDefined();

    await change(api);
    await wait(CHOICE_MS);

    expect(() => buttonNamed("Undo")).toThrow();
    expect(() => buttonNamed(SUGGEST)).toThrow();
  });

  it("stays next to a change of who to skip, which Undo leaves alone", async () => {
    const api = await takeSuggestion();
    typeInto(inputNamed("Add company or word"), "Agencies");
    press("Enter");
    await wait(CHOICE_MS);

    click(buttonNamed("Undo"));
    await wait(0);

    expect(api.stored()).toEqual({ ...PRODUCT, exclusions: ["Agencies"] });
  });

  it("is not called saved while a part of it is not", async () => {
    let isDown = true;
    await takeSuggestion({
      ...SUGGESTS,
      [SAVE]: (body, ...rest) =>
        isDown && JSON.stringify(body).includes("Ireland")
          ? Promise.resolve(undefined)
          : storeChanges(body, ...rest),
    });
    expect(pageText()).toContain("Suggested from your profile.");
    expect(pageText()).not.toContain("and saved.");

    isDown = false;
    click(buttonNamed("Try again", groupNamed("Locations")));
    await wait(0);
    expect(pageText()).toContain("Suggested from your profile and saved.");
  });

  it("stores nothing when the user leaves before it comes", async () => {
    const { answer, answers } = askedLater();
    const api = await openSettingsPage(TargetingPage, PRODUCT, { answers });
    click(buttonNamed(SUGGEST));
    await wait(0);

    unmountAll();
    await answer();
    await wait(time.ONE_MINUTE);

    expect(api.names()).toEqual([ASK]);
  });

  it("is gone with the page, and what it filled in stays", async () => {
    const api = await takeSuggestion();
    unmountAll();

    await openSettingsPage(TargetingPage, api.stored() ?? PRODUCT);

    expect(removableNames()).toEqual(["Studio owner", "Design", "Ireland"]);
    expect(() => buttonNamed("Undo")).toThrow();
  });

  it.each([
    ["the day's limit", { reason: "limit_reached", status: "refused" }, "today's limit"],
    ["a build", { reason: "not_ready", status: "refused" }, "being written right now"],
    ["a vague profile", { reason: "not_understood", status: "refused" }, "who buys from you"],
    ["a suggestion of everybody", { draft: NO_TARGETS, status: "written" }, "who buys from you"],
    ["a broken request", undefined, "nothing was changed"],
  ])("explains %s, stores nothing, and leaves the fields open", async (_case, answer, text) => {
    const api = await takeSuggestion({ [ASK]: () => Promise.resolve(answer) });

    expect(pageText()).toContain(text);
    expect(areFieldsLocked()).toBe(false);
    expect(api.saves()).toEqual([]);
  });

  it("leads to the company profile while nothing is known to suggest from", async () => {
    await openSettingsPage(
      TargetingPage,
      productFixture({ onboardingStep: null, status: "needs_description" }),
    );

    expect(document.querySelector("a[href='/acme/settings/profile']")).not.toBeNull();
    expect(() => buttonNamed(SUGGEST)).toThrow();
  });
});

describe("Signals", () => {
  it("stores a switch by itself, and nothing for one switched back", async () => {
    const api = await openSettingsPage(SignalsPage, PRODUCT);
    expect(() => buttonNamed("Save")).toThrow();

    click(switchNamed("Funding"));
    await wait(CHOICE_MS - 1);
    click(switchNamed("Funding"));
    await wait(time.ONE_MINUTE);
    expect(api.saves()).toEqual([]);

    await clickWithMouse(switchNamed("New job"));
    expect(document.querySelector("section [role='status']")?.textContent).toBe("Saving\u2026");
    await wait(CHOICE_MS);
    expect(api.saves()).toEqual([{ trackedEvents: ["funding", "job_change"] }]);
    expect(document.querySelector("section [role='status']")?.textContent).toBe("Saved");
  });

  it("keeps a switch that couldn't be saved, and one an agent switched meanwhile", async () => {
    let isDown = true;
    const api = await openSettingsPage(SignalsPage, PRODUCT, {
      answers: {
        [SAVE]: (...call) => (isDown ? Promise.resolve(undefined) : storeChanges(...call)),
      },
    });
    click(switchNamed("New job"));
    await wait(CHOICE_MS);
    expect(switchNamed("New job").getAttribute("aria-checked")).toBe("true");

    api.editElsewhere({ trackedEvents: ["funding", "job_opening"] });
    isDown = false;
    click(buttonNamed("Try again"));
    await wait(0);

    expect(api.stored()?.trackedEvents.toSorted()).toEqual([
      "funding",
      "job_change",
      "job_opening",
    ]);
  });
});

describe("the info icon at the title", () => {
  it.each<[string, ComponentType, string]>([
    ["Targeting", TargetingPage, "New leads have to fit what you choose here"],
    ["Signals", SignalsPage, "only while Job opening or Several openings is on."],
    ["Keywords", KeywordsPage, "Searches for a keyword you remove stop."],
    ["Competitors", CompetitorsPage, "through its LinkedIn page or X account"],
  ])("of %s says what a change does", async (title, page, text) => {
    await openSettingsPage(page, TARGETED);
    const icon = document.querySelector<HTMLElement>(`[aria-label="About ${title}"]`);
    expect(pageText()).not.toContain(text);

    act(() => icon?.click());
    await wait(1);

    expect(pageText()).toContain(text);
    expect(pageText()).not.toContain("When you save");
  });
});

describe("a member without rights", () => {
  const FILLED: ProductDto = {
    ...PRODUCT,
    competitors: [{ ...NO_COMPETITOR, domain: "globex.example", name: "Globex" }],
    keywords: ["late invoice"],
    targetCompanySizes: ["1-10"],
    targetTitles: ["Owner"],
  };
  const MEMBER = { organization: { viewerRole: "member" } } as const;

  it.each<[string, ComponentType, string[]]>([
    ["targeting", TargetingPage, ["Owner", "All industries", "1\u201310", "None"]],
    ["signals", SignalsPage, ["Funding"]],
    ["keywords", KeywordsPage, ["late invoice"]],
    ["competitors", CompetitorsPage, ["Globex", "globex.example"]],
  ])("reads %s, and has nothing to press or type in", async (_page, page, texts) => {
    await openSettingsPage(page, FILLED, MEMBER);

    for (const text of texts) {
      expect(pageText()).toContain(text);
    }

    expect(document.querySelectorAll("fieldset button:enabled, input:enabled")).toHaveLength(0);
  });

  it("is not offered a suggestion", async () => {
    await openSettingsPage(TargetingPage, PRODUCT, MEMBER);

    expect(pageText()).not.toContain("Choose who Huglead looks for");
    expect(pageText()).toContain("All job titles");
  });
});
