import { storageKeys } from "./storage-keys";

export type Theme = "dark" | "light" | "system";

export const THEME_ATTRIBUTE = "data-theme";

const [savedKey, attribute] = [storageKeys.theme, THEME_ATTRIBUTE].map((part) =>
  JSON.stringify(part),
);

export const themeScript = `try{var t=localStorage.getItem(${savedKey});if(t==="light"||t==="dark")document.documentElement.setAttribute(${attribute},t)}catch(e){}`;

export function parseTheme(saved: string | null): Theme {
  return saved === "dark" || saved === "light" ? saved : "system";
}

export function applyTheme(theme: Theme): void {
  if (theme === "system") {
    document.documentElement.removeAttribute(THEME_ATTRIBUTE);
  } else {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, theme);
  }
}
