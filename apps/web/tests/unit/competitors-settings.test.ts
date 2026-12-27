// @vitest-environment happy-dom
// A dialog closes at once.
// @vitest-environment-options {"settings":{"device":{"prefersReducedMotion":"reduce"}}}
import { time } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompetitorsPage } from "../../src/components/organizations/targeting/CompetitorsPage";
import { NO_COMPETITOR, type Competitor } from "../../src/lib/competitors";
import { hasUnsavedChanges, unsavedChangesStore } from "../../src/lib/unsaved-changes";
import {
  buttonNamed,
  click,
  groupNamed,
  labelledInput,
  press,
  removableNames,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import { storeChanges } from "../support/product-api";
import { productFixture } from "../support/product-fixture";
import { openSettingsPage } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const SAVE = "PATCH product";
const SEARCH = "GET companies";
const LONG_MS = 30 * time.ONE_SECOND;
// The page hears of a change with the next poll, and React shows it right after.
const POLL_MS = 5 * time.ONE_SECOND + 1;

const LINKED: Competitor = {
  ...NO_COMPETITOR,
  linkedinUrl: "https://linkedin.com/company/globex",
  name: "Globex",
};
const UNLINKED: Competitor = { ...NO_COMPETITOR, domain: "initech.example", name: "Initech" };

const EMPTY = productFixture({ onboardingStep: null, status: "ready" });
const PRODUCT: ProductDto = { ...EMPTY, competitors: [LINKED] };

const LAPSED = { organization: { accessState: "restricted" } } as const;

function dialog(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[role="dialog"]');

  if (found === null) {
    throw new Error("No dialog");
  }

  return found;
}

async function leaveDialog(name: string): Promise<void> {
  click(buttonNamed(name, dialog()));
  await wait(0);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
}

async function add(name: string): Promise<void> {
  click(buttonNamed("Add competitor"));
  await wait(0);
  typeInto(labelledInput("Name"), name);
  await leaveDialog("Add");
}

function pageText(): string {
  return document.body.textContent;
}

function isUnsaved(): boolean {
  return hasUnsavedChanges(unsavedChangesStore.getState());
}

function infoIcon(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[aria-label^="About Competitors"]');

  if (found === null) {
    throw new Error("No info icon");
  }

  return found;
}

function needsAttention(): boolean {
  return infoIcon().getAttribute("aria-label") === "About Competitors, needs attention";
}

async function openInfo(): Promise<void> {
  act(() => infoIcon().click());
  await wait(1);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("Competitors", () => {
  it("stores one change of the list per added, edited or removed competitor", async () => {
    const api = await openSettingsPage(CompetitorsPage, PRODUCT);
    expect(() => buttonNamed("Save")).toThrow();

    click(buttonNamed("Add competitor"));
    await wait(0);
    typeInto(labelledInput("Name"), "Initech");
    await wait(LONG_MS);
    expect(api.saves()).toEqual([]);
    expect(isUnsaved()).toBe(false);

    await leaveDialog("Add");
    const added = { ...NO_COMPETITOR, name: "Initech" };
    expect(api.saves()).toEqual([{ competitors: [LINKED, added] }]);

    click(buttonNamed("Edit Initech"));
    await wait(0);
    typeInto(labelledInput("Name"), "Initrode");
    await wait(LONG_MS);
    expect(api.saves()).toHaveLength(1);

    await leaveDialog("Save");
    const edited = { ...added, name: "Initrode" };
    expect(api.saves().slice(1)).toEqual([{ competitors: [LINKED, edited] }]);

    click(buttonNamed("Remove Globex"));
    await wait(LONG_MS);
    expect(api.saves().slice(2)).toEqual([{ competitors: [edited] }]);
  });

  it("stores nothing for a dialog that is cancelled", async () => {
    const api = await openSettingsPage(CompetitorsPage, PRODUCT);

    click(buttonNamed("Add competitor"));
    await wait(0);
    typeInto(labelledInput("Name"), "Initech");
    await leaveDialog("Cancel");
    click(buttonNamed("Edit Globex"));
    await wait(0);
    await leaveDialog("Cancel");
    await wait(LONG_MS);

    expect(api.saves()).toEqual([]);
  });

  it("says that it is saving and saved after the title of the list", async () => {
    await openSettingsPage(CompetitorsPage, PRODUCT, {
      answers: {
        [SAVE]: async (...call) => {
          await new Promise((resolve) => setTimeout(resolve, time.ONE_SECOND));
          return storeChanges(...call);
        },
      },
    });
    const status = () => document.querySelector("section [role='status']")?.textContent;

    click(buttonNamed("Remove Globex"));
    await wait(0);
    expect(status()).toBe("Saving\u2026");
    await wait(time.ONE_SECOND);
    expect(status()).toBe("Saved");
  });

  it("keeps a competitor that couldn't be stored, and stores it with Try again", async () => {
    let isDown = true;
    const api = await openSettingsPage(CompetitorsPage, PRODUCT, {
      answers: {
        [SAVE]: (...call) => (isDown ? Promise.resolve(undefined) : storeChanges(...call)),
      },
    });
    await add("Initech");
    expect(document.querySelector("[role='alert']")?.textContent).toContain("Couldn't save");
    expect(removableNames()).toEqual(["Globex", "Initech"]);
    expect(isUnsaved()).toBe(true);

    isDown = false;
    click(buttonNamed("Try again"));
    expect(document.activeElement).toBe(groupNamed("Competitors"));
    await wait(0);

    expect(api.stored()?.competitors).toHaveLength(2);
    expect(document.querySelector("[role='alert']")).toBeNull();
    expect(isUnsaved()).toBe(false);
  });

  it("keeps what an agent changed while the dialog was open", async () => {
    const api = await openSettingsPage(CompetitorsPage, PRODUCT);
    click(buttonNamed("Add competitor"));
    await wait(0);
    typeInto(labelledInput("Name"), "Initech");

    api.editElsewhere({ competitors: [UNLINKED] });
    await leaveDialog("Add");
    await wait(POLL_MS);
    // The agent's Initech and the user's are one company, and the agent's removal of Globex stays.
    expect(api.stored()?.competitors.map(({ name }) => name)).toEqual(["Initech"]);

    await add("Hooli");
    api.editElsewhere({ competitors: [] });
    await wait(POLL_MS);
    expect(removableNames()).toEqual([]);
  });

  it("mentions X only once a competitor's account there is known", async () => {
    const api = await openSettingsPage(CompetitorsPage, PRODUCT);
    expect(pageText()).toContain("engage with them on LinkedIn.");

    api.editElsewhere({ competitors: [{ ...LINKED, xHandle: "globex" }] });
    await wait(POLL_MS);

    expect(pageText()).toContain("on LinkedIn, and on X where it knows their account.");
    expect(pageText()).toContain("@globex");
  });

  it.each([
    ["searches companies while paying", {}, [SEARCH]],
    ["searches no company once the plan lapsed, and still stores", LAPSED, []],
  ])("%s", async (_case, options, asked) => {
    const api = await openSettingsPage(CompetitorsPage, EMPTY, options);
    click(buttonNamed("Add competitor"));
    await wait(0);
    typeInto(labelledInput("Name"), "Globex");
    await wait(time.ONE_SECOND);
    expect(api.names()).toEqual(asked);

    await leaveDialog("Add");

    expect(api.names()).toEqual([...asked, SAVE]);
    expect(removableNames()).toEqual(["Globex"]);
  });

  it("looks up no company whose page is pasted once the plan lapsed", async () => {
    const api = await openSettingsPage(CompetitorsPage, EMPTY, LAPSED);
    click(buttonNamed("Add competitor"));
    await wait(0);
    typeInto(labelledInput("Name"), "linkedin.com/company/globex");
    press("Enter");
    await leaveDialog("Add");

    expect(removableNames()).toEqual(["globex"]);
    expect(api.names()).toEqual([SAVE]);
  });
});

describe("the info icon at Competitors", () => {
  const WARNING = "Without a LinkedIn page or an X account, Huglead can't watch: ";

  it("names whoever can't be watched, from the stored list and not from an unsaved change", async () => {
    let isDown = true;
    const api = await openSettingsPage(CompetitorsPage, PRODUCT, {
      answers: {
        [SAVE]: (...call) => (isDown ? Promise.resolve(undefined) : storeChanges(...call)),
      },
    });
    expect(needsAttention()).toBe(false);
    await add("Initech");
    await add("Hooli");
    expect(needsAttention()).toBe(false);

    isDown = false;
    click(buttonNamed("Try again"));
    await wait(0);
    expect(needsAttention()).toBe(true);
    await openInfo();
    expect(pageText()).toContain(`${WARNING}Initech, Hooli. Add one in the list.`);

    unmountAll();
    await openSettingsPage(CompetitorsPage, api.stored() ?? EMPTY);
    expect(needsAttention(), "after a reload").toBe(true);
  });

  it("is plain with nobody to name", async () => {
    await openSettingsPage(CompetitorsPage, PRODUCT);

    expect(needsAttention()).toBe(false);
    await openInfo();
    expect(pageText()).not.toContain(WARNING);
  });

  it("is plain for a member, who can't add a link", async () => {
    await openSettingsPage(
      CompetitorsPage,
      { ...PRODUCT, competitors: [UNLINKED] },
      { organization: { viewerRole: "member" } },
    );

    expect(needsAttention()).toBe(false);
  });
});
