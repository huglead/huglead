// @vitest-environment happy-dom
import fc from "fast-check";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { storageKeys } from "../../src/lib/storage-keys";
import {
  applyTheme,
  readSavedTheme,
  resolveTheme,
  type Theme,
  THEME_ATTRIBUTE,
  themeScript,
} from "../../src/lib/theme";

const root = document.documentElement;

const themes = fc.constantFrom<Theme>("dark", "light", "system");

const savedValue = fc.option(
  fc.oneof(fc.constantFrom("dark", "light", "system", "", "Dark", " light"), fc.string()),
  { nil: null },
);

function save(value: string | null): void {
  localStorage.clear();

  if (value !== null) {
    localStorage.setItem(storageKeys.theme, value);
  }
}

function setSystem(scheme: "dark" | "light"): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === `(prefers-color-scheme: ${scheme})`,
  }));
}

function paintedBeforeHydration(context: object): string | null {
  root.removeAttribute(THEME_ATTRIBUTE);
  runInNewContext(themeScript, context);
  return root.getAttribute(THEME_ATTRIBUTE);
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  root.removeAttribute(THEME_ATTRIBUTE);
});

describe("the saved theme", () => {
  it("means the same to the pre-paint script and the toggle, whatever is stored", () => {
    fc.assert(
      fc.property(savedValue, (saved) => {
        save(saved);
        const choice = saved === "dark" || saved === "light" ? saved : null;

        expect(paintedBeforeHydration({ document, localStorage })).toBe(choice);
        expect(readSavedTheme()).toBe(choice ?? "system");
      }),
    );
  });

  it("is System, and throws nothing, when the browser blocks storage", () => {
    const blockedStorage = {
      document,
      get localStorage(): Storage {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    };

    expect(paintedBeforeHydration(blockedStorage)).toBeNull();

    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });

    expect(readSavedTheme()).toBe("system");
  });
});

describe("the resolved theme", () => {
  it("is the last applied choice, or else the system's", () => {
    fc.assert(
      fc.property(
        fc.array(themes, { minLength: 1 }),
        fc.constantFrom("dark", "light"),
        (choices, system) => {
          setSystem(system);
          choices.forEach(applyTheme);
          const last = choices.at(-1);

          expect(resolveTheme()).toBe(last === "system" ? system : last);
        },
      ),
    );
  });
});
