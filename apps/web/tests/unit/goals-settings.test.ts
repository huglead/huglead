// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalsPage } from "../../src/components/organizations/goals/GoalsPage";
import { hasUnsavedChanges, unsavedChangesStore } from "../../src/lib/unsaved-changes";
import {
  buttonNamed,
  chooseRadio,
  click,
  inputNamed,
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

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const PRODUCT = productFixture({
  campaignGoal: "meetings",
  onboardingStep: null,
  painPoints: ["Clients pay late"],
  status: "ready",
});

type Answer = typeof storeChanges;

function openGoals(product: ProductDto = PRODUCT, answer: Answer = storeChanges) {
  return openSettingsPage(GoalsPage, product, { answers: { "PATCH campaign": answer } });
}

function pageText(): string {
  return document.body.textContent;
}

function isUnsaved(): boolean {
  return hasUnsavedChanges(unsavedChangesStore.getState());
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("GoalsForm", () => {
  it("saves the last of several clicks after 1 s, or as soon as the user goes on", async () => {
    const api = await openGoals();
    chooseRadio("Professional");
    chooseRadio("Direct");
    await wait(time.HALF_SECOND);
    expect(api.saves()).toEqual([]);
    await wait(time.HALF_SECOND);
    expect(api.saves()).toEqual([{ tone: "direct" }]);

    chooseRadio("Start conversations");
    act(() => inputNamed("Add pain point").focus());
    await wait(0);
    expect(api.saves().slice(1)).toEqual([{ campaignGoal: "conversations" }]);
    expect(isUnsaved()).toBe(false);
  });

  it("saves pain points once a row is left or removed, down to none", async () => {
    const api = await openGoals();
    typeInto(inputNamed("Add pain point"), "Unpaid work");
    act(() => inputNamed("Add pain point").focus());
    await wait(0);
    expect(api.stored()?.painPoints).toEqual(["Clients pay late", "Unpaid work"]);

    click(buttonNamed("Remove pain point 2"));
    click(buttonNamed("Remove pain point 1"));
    await wait(time.ONE_SECOND);
    expect(api.stored()?.painPoints).toEqual([]);
  });

  it("keeps a choice that couldn't be saved, and saves it with Try again", async () => {
    const answer = vi.fn<Answer>(storeChanges).mockResolvedValueOnce(undefined);
    const api = await openGoals(PRODUCT, answer);
    chooseRadio("Direct");
    await wait(time.ONE_SECOND);
    expect(pageText()).toContain("Couldn't save your changes");
    expect(isUnsaved()).toBe(true);

    click(buttonNamed("Try again"));
    await wait(0);
    expect(api.stored()?.tone).toBe("direct");
    expect(isUnsaved()).toBe(false);
  });
});
