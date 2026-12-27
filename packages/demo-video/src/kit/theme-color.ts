export function themeColor(token: `--color-${string}`): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim();

  if (value === "") {
    throw new Error(`${token} is not a color token in apps/web/src/app/globals.css.`);
  }

  return value;
}
