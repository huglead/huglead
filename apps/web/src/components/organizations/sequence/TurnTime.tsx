import type { LeadTurnDto, SequenceHold } from "@huglead/shared/dtos";
import { holdNames } from "../../../lib/sequence-people";
import { SequenceTime } from "./SequenceTime";

interface TurnTimeProps {
  hold: SequenceHold | null;
  turn: LeadTurnDto;
}

export function TurnTime({ hold, turn: { at, isAsked } }: Readonly<TurnTimeProps>) {
  return hold === null ? (
    <SequenceTime at={at} form={isAsked ? "left" : "until"} />
  ) : (
    <span className="whitespace-nowrap">{holdNames[hold]}</span>
  );
}
