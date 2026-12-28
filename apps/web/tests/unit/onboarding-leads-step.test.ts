// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import type { LeadPreviewDto } from "@huglead/shared/dtos";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OnboardingLeadsStep } from "../../src/components/organizations/OnboardingLeadsStep";
import { buttonNamed, click, mount, unmountAll } from "../support/dom";
import { leadPreviewFixture, previewLeadFixture } from "../support/lead-preview-fixture";
import { createProductApi, ORGANIZATION_ID } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const LOAD = "GET preview";
const CONTINUE = "Continue to payment";
const CHANGE = "Change who we look for";
const NOW = new Date("2026-06-01T08:10:00.000Z");
const FOUND = leadPreviewFixture({ leads: [previewLeadFixture()], status: "done" });

const onBack = vi.fn<() => void>();
const onContinue = vi.fn<() => void>();
const onRetry = vi.fn<() => void>();

async function pass(milliseconds: number): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(milliseconds));
}

type Load = () => LeadPreviewDto | Promise<LeadPreviewDto> | undefined;

async function openStep(load: Load, canGoBack = true) {
  const api = createProductApi(productFixture(), { [LOAD]: () => Promise.resolve(load()) });
  mount(
    createElement(
      api.Provider,
      null,
      createElement(OnboardingLeadsStep, {
        isStarting: false,
        onBack: canGoBack ? onBack : null,
        onContinue,
        onRetry,
        organizationId: ORGANIZATION_ID,
        progress: null,
      }),
    ),
  );
  await pass(time.ONE_SECOND);

  return { loads: () => api.names().filter((name) => name === LOAD).length };
}

function heading(): string | undefined {
  return document.querySelector("h2")?.textContent;
}

function hasButton(name: string): boolean {
  return [...document.querySelectorAll("button")].some(({ textContent }) => textContent === name);
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("the leads step", () => {
  it("asks again while the search runs, and stops once it is over", async () => {
    let preview = leadPreviewFixture();
    const api = await openStep(() => preview);
    expect(heading()).toBe("Looking for your first leads");
    expect(document.querySelectorAll("li")).toHaveLength(4);

    preview = { ...preview, leads: FOUND.leads };
    await pass(3 * time.ONE_SECOND);
    expect(heading()).toBe("Your first leads");
    expect(document.body.textContent).toContain("Waits weeks for clients to pay");
    expect(document.body.textContent).toContain("0 of 9");

    preview = FOUND;
    await pass(3 * time.ONE_SECOND);
    const loads = api.loads();
    await pass(time.ONE_MINUTE);
    expect(api.loads()).toBe(loads);
  });

  it("adds a picture that arrives after the search, and never waits for one that doesn't", async () => {
    const photoUrl = "https://cdn.huglead.com/people/robin/1.jpg";
    let preview: LeadPreviewDto = { ...FOUND, photosPending: true };
    const api = await openStep(() => preview);
    expect(hasButton(CONTINUE)).toBe(true);
    expect(document.querySelector("li")?.textContent).toMatch(/^RO/);

    preview = { ...FOUND, leads: [previewLeadFixture({ photoUrl })] };
    await pass(3 * time.ONE_SECOND);
    const photo = document.querySelector("li img");
    expect(photo?.getAttribute("src")).toBe(photoUrl);

    const loads = api.loads();
    await pass(time.ONE_MINUTE);
    expect(api.loads()).toBe(loads);

    act(() => {
      photo?.dispatchEvent(new Event("error"));
    });
    expect(document.querySelector("li img")).toBeNull();
    expect(document.querySelector("li")?.textContent).toMatch(/^RO/);
  });

  it("keeps one line for who a lead is, so a bio that arrives late moves nothing", async () => {
    const bio = "Runs a studio in Lisbon. ".repeat(10).trim();
    const lead = previewLeadFixture({ company: null, location: null, role: null });
    let preview: LeadPreviewDto = { ...FOUND, leads: [lead], photosPending: true };
    await openStep(() => preview);
    const row = document.querySelector("li");
    const line = document.querySelector<HTMLElement>("li [title^='No position']");
    const lines = row?.querySelectorAll("*").length;
    expect(line?.textContent).toBe("No position or company found");
    expect(hasButton(CONTINUE)).toBe(true);

    preview = { ...preview, leads: [{ ...lead, role: bio }] };
    await pass(3 * time.ONE_SECOND);

    expect(line?.isConnected).toBe(true);
    expect([line?.textContent, line?.title]).toEqual([bio, bio]);
    expect(row?.querySelectorAll("*")).toHaveLength(lines ?? 0);
  });

  it.each<[string, LeadPreviewDto | undefined]>([
    ["done with a lead", FOUND],
    ["done without a lead", leadPreviewFixture({ status: "done" })],
    ["failed", leadPreviewFixture({ status: "failed" })],
    ["not loaded", undefined],
  ])("leads to the payment when it is %s", async (_case, preview) => {
    await openStep(() => preview);
    await pass(time.TEN_SECONDS);

    click(buttonNamed(CONTINUE));

    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("offers no payment while it loads or searches, with or without leads", async () => {
    let preview = leadPreviewFixture();
    await openStep(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2 * time.ONE_SECOND));
      return preview;
    });
    expect(document.body.textContent).toContain("Loading your leads");
    expect(hasButton(CONTINUE)).toBe(false);

    await pass(2 * time.ONE_SECOND);
    expect(heading()).toBe("Looking for your first leads");
    expect(hasButton(CONTINUE)).toBe(false);

    preview = { ...preview, leads: FOUND.leads };
    await pass(5 * time.ONE_SECOND);
    expect(heading()).toBe("Your first leads");
    expect(hasButton(CONTINUE)).toBe(false);
    expect(hasButton("Back")).toBe(true);
  });

  it("leads to the payment when the search can no longer be followed, until it can again", async () => {
    let preview: LeadPreviewDto | undefined = leadPreviewFixture();
    await openStep(() => preview);

    preview = undefined;
    await pass(time.THIRTY_SECONDS);
    expect(hasButton(CONTINUE)).toBe(true);
    expect(document.body.textContent).toContain("We can't check on the search right now.");

    preview = leadPreviewFixture();
    await pass(time.THIRTY_SECONDS);
    expect(hasButton(CONTINUE)).toBe(false);
  });

  it("offers to change the targeting only when nobody was found", async () => {
    await openStep(() => leadPreviewFixture({ status: "done" }));

    click(buttonNamed(CHANGE));

    expect(onBack).toHaveBeenCalledOnce();
    expect(hasButton("Back")).toBe(false);
  });

  it("offers no way back while the choices are closed", async () => {
    await openStep(() => leadPreviewFixture({ status: "done" }), false);

    expect(hasButton(CHANGE)).toBe(false);
    expect(hasButton("Back")).toBe(false);
    expect(hasButton(CONTINUE)).toBe(true);
  });

  it("offers another try from the moment one can start", async () => {
    const retryAt = new Date(NOW.getTime() + time.ONE_MINUTE).toISOString();
    await openStep(() => leadPreviewFixture({ retryAt, status: "failed" }));
    expect(hasButton("Try again")).toBe(false);

    await pass(time.ONE_MINUTE);
    click(buttonNamed("Try again"));

    expect(onRetry).toHaveBeenCalledOnce();
  });
});
