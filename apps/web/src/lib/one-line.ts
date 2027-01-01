const WHITESPACE = /\s+/g;

export function oneLine(text: string): string {
  return text.replace(WHITESPACE, " ").trim();
}
