const RANGE = /^([\d,]+)\s?[-\u2013]\s?([\d,]+)$/u;
const COUNT = /^([\d,]+)(\+?)$/u;

function amount(digits: string): string {
  return Number(digits.replaceAll(",", "")).toLocaleString("en-GB");
}

/** Writes a stored headcount in words; a text of another form already says what it counts. */
export function companySizeLabel(size: string): string {
  const [, min, max] = RANGE.exec(size) ?? [];

  if (min !== undefined && max !== undefined) {
    return `${amount(min)} to ${amount(max)} employees`;
  }

  const [, count, plus = ""] = COUNT.exec(size) ?? [];

  if (count === undefined) {
    return size;
  }

  return size === "1" ? "1 employee" : `${amount(count)}${plus} employees`;
}
