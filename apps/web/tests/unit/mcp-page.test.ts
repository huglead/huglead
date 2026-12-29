// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type { ConnectedAppDto } from "@huglead/shared/dtos";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrganizationMcp from "../../src/app/(organization)/[organizationSlug]/settings/mcp/page";
import { buttonNamed, click, unmountAll, wait } from "../support/dom";
import { refusal } from "../support/product-api";
import { productFixture } from "../support/product-fixture";
import { openSettingsPage } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

const { toast } = vi.hoisted(() => ({
  toast: { error: vi.fn<(text: string) => void>(), success: vi.fn<(text: string) => void>() },
}));

vi.mock("sonner", () => ({ toast }));

const SWAP_MS = 200;
const DIALOG_CLOSED_MS = time.ONE_SECOND;
const RETRIES_MS = 10 * time.ONE_SECOND;
const NO_APPS = "No apps connected yet.";
const LOAD_ERROR = "We couldn't load your connected apps.";

const CLAUDE: ConnectedAppDto = {
  connectedAt: "2026-12-29T13:12:00.000Z",
  id: "claude-row",
  name: "Claude",
};
const UNNAMED: ConnectedAppDto = {
  connectedAt: "2026-12-28T09:00:00.000Z",
  id: "unnamed-row",
  name: null,
};

function serverFailure(): Response {
  return refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.INTERNAL_SERVER_ERROR);
}

async function open(connected: readonly ConnectedAppDto[], { failing = false } = {}) {
  const server = { apps: [...connected], failing };
  const answer = (data: () => unknown) => () =>
    Promise.resolve(server.failing ? serverFailure() : data());
  const disconnects = connected.map(({ id }) => [
    `DELETE ${id}`,
    answer(() => {
      server.apps = server.apps.filter((app) => app.id !== id);
      return null;
    }),
  ]);
  const api = await openSettingsPage(OrganizationMcp, productFixture(), {
    answers: {
      "GET connected-apps": answer(() => server.apps),
      ...Object.fromEntries(disconnects),
    },
  });
  await wait(1);

  return {
    disconnected: () => api.names().filter((name) => name.startsWith("DELETE")),
    server,
  };
}

function list(): HTMLElement | null {
  return document.querySelector("ul[aria-label='Connected apps']");
}

function appNames(): string[] {
  return [...(list()?.querySelectorAll("bdi") ?? [])].map(({ textContent }) => textContent);
}

function section(): HTMLElement | null {
  const heading = [...document.querySelectorAll("h5")].find(
    ({ textContent }) => textContent === "Connected apps",
  );

  return heading?.closest("section") ?? null;
}

function dialog(): HTMLElement | null {
  return document.querySelector("[role=presentation]:not([inert]) [role=dialog]");
}

function dialogButton(name: string): HTMLButtonElement {
  return buttonNamed(name, dialog() ?? undefined);
}

function tabNamed(name: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>("[role=tab]")].find(
    ({ textContent }) => textContent === name,
  );

  if (found === undefined) {
    throw new Error(`No tab "${name}"`);
  }

  return found;
}

function shownStepsOf(name: string): string | null {
  const steps = document.getElementById(tabNamed(name).getAttribute("aria-controls") ?? "");

  return steps?.hidden === false ? steps.textContent : null;
}

async function askToDisconnect(name: string): Promise<void> {
  click(buttonNamed(`Disconnect ${name}`));
  await wait(SWAP_MS);
}

async function confirm(): Promise<void> {
  click(dialogButton("Disconnect"));
  await wait(SWAP_MS);
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-29T14:00:00.000Z") });
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("the connected apps on the MCP page", () => {
  it("lists an app allowed in another tab as soon as this one gets the focus", async () => {
    const { server } = await open([]);
    expect(section()?.textContent).toContain(NO_APPS);

    server.apps = [CLAUDE, UNNAMED];
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await wait(1);

    expect(appNames()).toEqual(["Claude", "Unnamed app"]);
    expect(list()?.textContent).toContain("Connected Dec 29");
  });

  it("names the app in the dialog and changes nothing on Cancel", async () => {
    const { disconnected } = await open([CLAUDE, UNNAMED]);
    await askToDisconnect("Unnamed app");

    expect(dialog()?.textContent).toContain(
      "Unnamed app loses access to Huglead right away. You can connect it again later.",
    );
    click(dialogButton("Cancel"));
    await wait(DIALOG_CLOSED_MS);

    expect(dialog()).toBeNull();
    expect(disconnected()).toEqual([]);
    expect(appNames()).toEqual(["Claude", "Unnamed app"]);
  });

  it("removes the row and moves the focus to the list, or to the section after the last app", async () => {
    await open([CLAUDE, UNNAMED]);
    await askToDisconnect("Claude");
    await confirm();
    await wait(DIALOG_CLOSED_MS);

    expect(dialog()).toBeNull();
    expect(toast.success).toHaveBeenLastCalledWith("Disconnected Claude");
    expect(appNames()).toEqual(["Unnamed app"]);
    expect(document.activeElement).toBe(list());

    await askToDisconnect("Unnamed app");
    await confirm();
    await wait(DIALOG_CLOSED_MS);

    expect(section()?.textContent).toContain(NO_APPS);
    expect(document.activeElement).toBe(section());
  });

  it("keeps the dialog open when the server fails, and the retry finishes the work", async () => {
    const { disconnected, server } = await open([CLAUDE]);
    await askToDisconnect("Claude");
    server.failing = true;
    await confirm();

    expect(dialogButton("Couldn't disconnect · retry").disabled).toBe(false);
    expect(appNames()).toEqual(["Claude"]);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Failed to disconnect the app");

    server.failing = false;
    click(dialogButton("Couldn't disconnect · retry"));
    await wait(DIALOG_CLOSED_MS);

    expect(disconnected()).toEqual(["DELETE claude-row", "DELETE claude-row"]);
    expect(dialog()).toBeNull();
    expect(section()?.textContent).toContain(NO_APPS);
  });

  it("says when the list can't be loaded, keeps the steps working and loads it on Try again", async () => {
    const { server } = await open([CLAUDE], { failing: true });
    await wait(RETRIES_MS);

    expect(section()?.textContent).toContain(LOAD_ERROR);
    click(tabNamed("ChatGPT"));
    await wait(SWAP_MS);
    expect(shownStepsOf("ChatGPT")).toContain("OpenAI's guide");

    server.failing = false;
    click(buttonNamed("Try again"));
    await wait(1);

    expect(section()?.textContent).not.toContain(LOAD_ERROR);
    expect(appNames()).toEqual(["Claude"]);
  });
});
