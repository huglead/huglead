import { oneLine } from "./one-line";

export function locationTexts(location: string): [whole: string, ...shorter: string[]] {
  const whole = oneLine(location);
  const parts = whole
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const [first = whole, ...others] = parts;
  const shorter = [`${first}, ${others.at(-1) ?? ""}`, first];

  return [whole, ...shorter.filter((text) => text.length < whole.length)];
}
