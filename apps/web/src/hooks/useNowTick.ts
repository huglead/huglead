"use client";

import { time } from "@huglead/shared/constants";
import { useSyncExternalStore } from "react";
import { createTickClock } from "../lib/tick-clock";

const clock = createTickClock(time.THIRTY_SECONDS);
const secondClock = createTickClock(time.ONE_SECOND);

function useNowTick(): number {
  return useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getServerSnapshot);
}

export function useFormatNow(): number {
  const tick = useNowTick();

  return tick === 0 ? 0 : Math.max(tick, Date.now());
}

/** What `read` says now, asked every second. Only another answer draws the component again. */
export function useEverySecond<T extends string | null>(read: (now: number) => T): T {
  return useSyncExternalStore(
    secondClock.subscribe,
    () => read(secondClock.getSnapshot()),
    () => read(secondClock.getServerSnapshot()),
  );
}
