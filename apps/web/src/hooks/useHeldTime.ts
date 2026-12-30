"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useAfterPress } from "./useAfterPress";

interface HeldTimeInput {
  at: Date;
  isChoosing: boolean;
  onChoose: (at: Date, onSettled: () => void) => void;
}

interface HeldTime {
  drop: () => void;
  hold: (at: Date) => void;
  shownAt: Date;
}

// Keeps a picked time here until the founder is done choosing, and hands it over once. A scheduled
// post would otherwise move with every click, and could go out at a time picked on the way.
export function useHeldTime({ at, isChoosing, onChoose }: HeldTimeInput): HeldTime {
  const held = useRef<Date | null>(null);
  const [picked, setPicked] = useState<Date | null>(null);

  const handOver = () => {
    const chosen = held.current;
    held.current = null;

    if (chosen === null) {
      return;
    }

    const letGo = () => setPicked((shown) => (shown === chosen ? null : shown));

    if (chosen.getTime() === at.getTime()) {
      letGo();
    } else {
      onChoose(chosen, letGo);
    }
  };

  // The press that closes the picker may be on a button that drops the time.
  const handOverAfterPress = useAfterPress(() => {
    if (!isChoosing) {
      handOver();
    }
  });
  const finish = useEffectEvent(() => handOverAfterPress());
  const leave = useEffectEvent(() => handOver());

  useEffect(() => {
    if (!isChoosing) {
      finish();
    }
  }, [isChoosing]);

  useEffect(() => () => leave(), []);

  return {
    drop: () => {
      held.current = null;
      setPicked(null);
    },
    hold: (time) => {
      held.current = time;
      setPicked(time);
    },
    shownAt: picked ?? at,
  };
}
