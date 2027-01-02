import { time } from "@huglead/shared/constants";

const NINE = 9 * time.ONE_HOUR;

const clocks = new Map<string, Intl.DateTimeFormat>();

function clockIn(timeZone: string): Intl.DateTimeFormat {
  const known = clocks.get(timeZone);

  if (known !== undefined) {
    return known;
  }

  const clock = new Intl.DateTimeFormat("en-GB", {
    hourCycle: "h23",
    timeStyle: "medium",
    timeZone,
  });
  clocks.set(timeZone, clock);

  return clock;
}

function clockAt(at: number, timeZone: string): number {
  return Date.parse(`1970-01-01T${clockIn(timeZone).format(at)}Z`);
}

export function fromNineOClock(at: number, timeZone: string): number {
  const early = NINE - clockAt(at, timeZone);

  if (early <= 0) {
    return at;
  }

  const nine = at + early;
  return nine + NINE - clockAt(nine, timeZone);
}
