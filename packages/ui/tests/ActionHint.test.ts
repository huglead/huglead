import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionHint } from "../src/components/ActionHint.js";

const BIO = "Building sevenhills.example\nCoffee, trains, small teams.";

const roots: Root[] = [];

function renderHint(hint: string | null, focusable: boolean): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(createElement(ActionHint, { children: "Building…", focusable, hint })));
  const target = container.querySelector<HTMLElement>("span");

  if (target === null) {
    throw new Error("No text to press");
  }

  return target;
}

async function tap(target: HTMLElement): Promise<void> {
  await act(async () => {
    for (const type of ["pointerdown", "pointerup"]) {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "touch" }));
    }

    target.click();
    await vi.advanceTimersByTimeAsync(50);
  });
}

function popup(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[role=tooltip]");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
});

afterEach(() => {
  roots.splice(0).forEach((root) => act(() => root.unmount()));
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ActionHint", () => {
  it("shows the whole of a cut text on a tap, with its line breaks", async () => {
    await tap(renderHint(BIO, true));

    expect(popup()?.textContent).toBe(BIO);
  });

  it.each([
    ["what a button does", BIO, false],
    ["a text that isn't cut", null, true],
  ])("stays closed on a tap on %s", async (_target, hint, focusable) => {
    await tap(renderHint(hint, focusable));

    expect(popup()).toBeNull();
  });
});
