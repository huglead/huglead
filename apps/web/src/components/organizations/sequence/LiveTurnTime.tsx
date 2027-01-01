"use client";

import type { LeadTurnDto, SequenceDto } from "@huglead/shared/dtos";
import { holdOf } from "@huglead/shared/sequence";
import { useEverySecond } from "../../../hooks/useNowTick";
import { TurnTime } from "./TurnTime";

interface LiveTurnTimeProps {
  sequence: SequenceDto;
  turn: LeadTurnDto;
}

export function LiveTurnTime({ sequence, turn }: Readonly<LiveTurnTimeProps>) {
  const hold = useEverySecond((now) => holdOf(turn, sequence, now));
  return <TurnTime hold={hold} turn={turn} />;
}
