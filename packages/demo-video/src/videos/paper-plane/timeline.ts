export const DURATION = 16.2;

export const pen = {
  enter: 0.04,
  land: 1.82,
  leave: 2.58,
  sweep: 0.14,
  sweepTime: 1.4,
  swipe: 1.9,
  swipeTime: 0.6,
  write: 3.3,
  writeTime: 1.55,
} as const;

export const postOut = { at: 2.98, duration: 0.6 } as const;

export const letter = { at: 2.62, duration: 0.85 } as const;

export const folds = {
  topCorner: { at: 6.95, duration: 0.66 },
  bottomCorner: { at: 7.93, duration: 0.62 },
  topEdge: { at: 8.85, duration: 0.54 },
  bottomEdge: { at: 9.65, duration: 0.5 },
  half: { at: 10.43, duration: 0.62 },
  wings: { at: 11.12, duration: 0.6 },
} as const;

export const flight = {
  gone: 14.25,
  grab: 12.05,
  lift: 12.1,
  pull: 12.5,
  release: 13.05,
  throwAt: 12.86,
} as const;

export const arrivals = {
  at: 13.15,
  duration: 1.2,
  last: 14.5,
  lastDuration: 1.35,
  spread: 0.75,
} as const;
