// @vitest-environment happy-dom
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useResolvedTheme } from "../../src/hooks/useResolvedTheme";
import { useTheme, useThemeSync } from "../../src/hooks/useTheme";
import { buttonNamed, click, mount, unmountAll } from "../support/dom";

const system = new (class extends EventTarget {
  public matches = false;
})();

let shown: string | null = null;

function Page() {
  useThemeSync();
  shown = useResolvedTheme();
  const { setTheme } = useTheme();

  return (["dark", "light", "system"] as const).map((choice) =>
    createElement("button", { key: choice, onClick: () => setTheme(choice) }, choice),
  );
}

function systemTurns(theme: "dark" | "light"): void {
  system.matches = theme === "dark";
  act(() => {
    system.dispatchEvent(new Event("change"));
  });
}

beforeEach(() => {
  system.matches = false;
  vi.stubGlobal("matchMedia", () => system);
});

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("useResolvedTheme", () => {
  it("follows the system until a theme is chosen, and again once the choice is gone", () => {
    mount(createElement(Page));
    expect(shown).toBe("light");

    systemTurns("dark");
    expect(shown).toBe("dark");

    click(buttonNamed("light"));
    expect(shown).toBe("light");

    systemTurns("light");
    systemTurns("dark");
    expect(shown).toBe("light");

    click(buttonNamed("system"));
    expect(shown).toBe("dark");
  });
});
