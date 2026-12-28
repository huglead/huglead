import { clickTime } from "../../kit/math/cursor";

export const DURATION = 18;
export const at = {
  field: 0.5,
  paste: 0.75,
  analyze: 2.05,
  search: 2.25,
  rows: [2.8, 3.12, 3.44, 3.76],
  pick: 4.7,
  open: 4.99,
  words: 4.89,
  ask: 7,
  truck: 8.1,
  panel: 8.2,
  light: 9.35,
  push: 10.8,
  copy: 12.5,
  sent: 13.8,
  home: 15.2,
} as const;

export const clicked = {
  field: clickTime({ at: at.field }),
  analyze: clickTime({ at: at.analyze }),
  pick: clickTime({ at: at.pick }),
  copy: clickTime({ at: at.copy }),
  sent: clickTime({ at: at.sent }),
} as const;

export const TAKE = { home: 2.75, open: 1.15, push: 1.2, truck: 1.75 } as const;

export function part(amount: number, from: number, until: number): number {
  return Math.min(1, Math.max(0, (amount - from) / (until - from)));
}
