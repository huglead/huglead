// @vitest-environment happy-dom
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
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

const SAVE = "PATCH product";
const SEARCH = "GET companies";
const READ_NOT_FOUND = "GET x-accounts-not-found";
const LONG_MS = 30 * time.ONE_SECOND;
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
    ["searches companies while paying", {}, [SEARCH, READ_NOT_FOUND]],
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

describe("a competitor without a logo", () => {
  const READ_LOGO = "GET logo";
  const LOGO = "https://media.licdn.com/globex.png";
  const answers = { [READ_LOGO]: async () => ({ logoUrl: LOGO, status: "found" }) };

  it.each([
    ["is shown with the one that is looked up", {}, [LOGO]],
    ["keeps its letter for a member", { organization: { viewerRole: "member" } } as const, []],
    ["keeps its letter once the plan lapsed", LAPSED, []],
  ])("%s", async (_case, options, logos) => {
    const api = await openSettingsPage(CompetitorsPage, PRODUCT, { answers, ...options });
    await wait(time.ONE_SECOND);
    await wait(1);

    expect([...document.querySelectorAll("img")].map(({ src }) => src)).toEqual(logos);
    expect(api.names().filter((name) => name === READ_LOGO)).toHaveLength(logos.length);
  });

  it("is shown with its letter instead of a stored SVG to a member, who asks for nothing", async () => {
    const logoUrl = "https://media.brand.dev/globex.svg";
    const product = { ...PRODUCT, competitors: [{ ...LINKED, logoUrl }] };
    const api = await openSettingsPage(CompetitorsPage, product, {
      answers,
      organization: { viewerRole: "member" },
    });
    await wait(time.ONE_SECOND);
    await wait(1);

    expect(document.querySelector("img")).toBeNull();
    expect(pageText()).toContain("GGlobex");
    expect(api.names()).not.toContain(READ_LOGO);
  });
});

describe("a competitor whose X account wasn't found", () => {
  const NOT_FOUND = "We couldn't find its X account.";
  const CORRECT = `${NOT_FOUND} Correct it`;
  const MISTYPED: Competitor = { ...LINKED, xHandle: "Globex_HQ" };
  const KNOWN: Competitor = { ...UNLINKED, xHandle: "initech" };
  const STORED: ProductDto = { ...EMPTY, competitors: [MISTYPED, KNOWN] };
  const answers = {
    [READ_NOT_FOUND]: async () => ({ own: ["initech"], competitors: ["globex_hq"] }),
  };

  async function untilAnswered(): Promise<void> {
    await wait(time.ONE_SECOND);
    await wait(1);
  }

  function rowOf(name: string): string | undefined {
    return document.querySelector(`[title="${name}"]`)?.closest("li")?.textContent;
  }

  it("says so in its row, and is corrected in its dialog", async () => {
    const api = await openSettingsPage(CompetitorsPage, STORED, { answers });
    expect(pageText()).not.toContain(NOT_FOUND);
    await untilAnswered();
    expect(rowOf("Initech")).not.toContain(NOT_FOUND);

    click(buttonNamed(CORRECT));
    await wait(0);
    typeInto(labelledInput("X"), "globex");
    await leaveDialog("Save");

    expect(pageText()).not.toContain(NOT_FOUND);
    expect(api.saves()).toEqual([{ competitors: [{ ...MISTYPED, xHandle: "globex" }, KNOWN] }]);
  });

  it("asks again after the last X account is removed, for the pages opened next", async () => {
    const api = await openSettingsPage(
      CompetitorsPage,
      { ...EMPTY, competitors: [MISTYPED] },
      { answers },
    );
    await untilAnswered();
    click(buttonNamed("Remove Globex"));
    await untilAnswered();

    expect(api.names()).toEqual([READ_NOT_FOUND, SAVE, READ_NOT_FOUND]);
  });

  it("only says so to a member", async () => {
    await openSettingsPage(CompetitorsPage, STORED, {
      answers,
      organization: { viewerRole: "member" },
    });
    await untilAnswered();

    expect(rowOf("Globex")).toContain(NOT_FOUND);
    expect(pageText()).not.toContain("Correct it");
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
