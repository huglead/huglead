// @vitest-environment happy-dom
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storageKeys } from "../../src/lib/storage-keys";
import { type Theme, THEME_ATTRIBUTE } from "../../src/lib/theme";
import { buttonNamed, click, mount, unmountAll } from "../support/dom";

vi.mock("../../src/lib/error-reporting");

const root = document.documentElement;

async function openPage(): Promise<() => Theme | undefined> {
  vi.resetModules();
  const { useTheme, useThemeSync } = await import("../../src/hooks/useTheme");
  let shown: Theme | undefined;

  function Page() {
    useThemeSync();
    return null;
  }

  function Toggle() {
    const { setTheme, theme } = useTheme();
    shown = theme;

    return (["dark", "light", "system"] as const).map((choice) =>
      createElement("button", { key: choice, onClick: () => setTheme(choice) }, choice),
    );
  }

  mount(createElement(Page));

  return () => {
    if (shown === undefined) {
      mount(createElement(Toggle));
    }

    return shown;
  };
}

function painted(): string | null {
  return root.getAttribute(THEME_ATTRIBUTE);
}

function chooseInAnotherTab(theme: Theme): void {
  const newValue = theme === "system" ? null : theme;

  if (newValue === null) {
    localStorage.removeItem(storageKeys.theme);
  } else {
    localStorage.setItem(storageKeys.theme, newValue);
  }

  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: storageKeys.theme, newValue }));
  });
}

function blockStorage(): void {
  const refuse = () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };

  vi.stubGlobal("localStorage", { getItem: refuse, removeItem: refuse, setItem: refuse });
}

beforeEach(() => {
  localStorage.clear();
  root.removeAttribute(THEME_ATTRIBUTE);
});

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

describe("useTheme", () => {
  it("repaints the page and saves the choice, and System forgets it", async () => {
    const toggle = await openPage();
    expect(toggle()).toBe("system");

    click(buttonNamed("dark"));
    expect(toggle()).toBe("dark");
    expect(painted()).toBe("dark");
    expect(localStorage.getItem(storageKeys.theme)).toBe("dark");

    click(buttonNamed("system"));
    expect(toggle()).toBe("system");
    expect(painted()).toBeNull();
    expect(localStorage.getItem(storageKeys.theme)).toBeNull();
  });

  it("puts the saved choice back when React has replaced <html>", async () => {
    localStorage.setItem(storageKeys.theme, "dark");
    await openPage();

    expect(painted()).toBe("dark");
  });

  it("follows a choice made in another tab before the toggle is ever opened", async () => {
    localStorage.setItem(storageKeys.theme, "light");
    const toggle = await openPage();

    chooseInAnotherTab("dark");
    expect(painted()).toBe("dark");
    expect(toggle()).toBe("dark");

    chooseInAnotherTab("system");
    expect(painted()).toBeNull();
    expect(toggle()).toBe("system");
  });

  it("goes back to the system when another tab clears the site's storage", async () => {
    localStorage.setItem(storageKeys.theme, "dark");
    const toggle = await openPage();

    localStorage.clear();
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
    });

    expect(painted()).toBeNull();
    expect(toggle()).toBe("system");
  });

  it("ignores what another tab saves under other keys", async () => {
    localStorage.setItem(storageKeys.theme, "dark");
    const toggle = await openPage();

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: storageKeys.sidebarCollapsed, newValue: "light" }),
      );
    });

    expect(painted()).toBe("dark");
    expect(toggle()).toBe("dark");
  });

  it("catches up on a choice made while the page was in the back-forward cache", async () => {
    const toggle = await openPage();
    localStorage.setItem(storageKeys.theme, "dark");

    act(() => {
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    });

    expect(painted()).toBe("dark");
    expect(toggle()).toBe("dark");
  });

  it("still changes the open page when the browser blocks storage", async () => {
    blockStorage();
    const toggle = await openPage();
    expect(toggle()).toBe("system");

    click(buttonNamed("dark"));

    expect(toggle()).toBe("dark");
    expect(painted()).toBe("dark");
  });
});
