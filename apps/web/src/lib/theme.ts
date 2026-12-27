import { storageKeys } from "./storage-keys";

export type Theme = "dark" | "light" | "system";

type ResolvedTheme = Exclude<Theme, "system">;

export const THEME_ATTRIBUTE = "data-theme";

const DARK_SYSTEM_QUERY = "(prefers-color-scheme: dark)";

const [savedKey, attribute] = [storageKeys.theme, THEME_ATTRIBUTE].map((part) =>
  JSON.stringify(part),
);

export const themeScript = `try{var t=localStorage.getItem(${savedKey});if(t==="light"||t==="dark")document.documentElement.setAttribute(${attribute},t)}catch(e){}`;

export function parseTheme(saved: string | null): Theme {
  return saved === "dark" || saved === "light" ? saved : "system";
}

export function readSavedTheme(): Theme {
  try {
    return parseTheme(localStorage.getItem(storageKeys.theme));
  } catch {
    // Storage is blocked, so no choice can be saved.
    return "system";
  }
}

export function applyTheme(theme: Theme): void {
  if (theme === "system") {
    document.documentElement.removeAttribute(THEME_ATTRIBUTE);
  } else {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, theme);
  }
}

export function resolveTheme(): ResolvedTheme {
  const theme = parseTheme(document.documentElement.getAttribute(THEME_ATTRIBUTE));

  if (theme !== "system") {
    return theme;
  }

  return window.matchMedia(DARK_SYSTEM_QUERY).matches ? "dark" : "light";
}
