"use client";

import { ActionHint } from "@huglead/ui";
import { useEverySecond } from "../../../hooks/useNowTick";
import { dayText, exactTimeText, timeLeftText, untilText } from "../../../lib/sequence-times";

export type SequenceTimeForm = "day" | "left" | "until";

const TEXTS: Readonly<Record<SequenceTimeForm, (at: string, now: number) => string>> = {
  day: dayText,
  left: (at, now) => timeLeftText(Date.parse(at), now),
  until: (at, now) => untilText(Date.parse(at), now),
};

interface SequenceTimeProps {
  at: string;
  form: SequenceTimeForm;
}

export function SequenceTime({ at, form }: Readonly<SequenceTimeProps>) {
  const text = useEverySecond((now) => TEXTS[form](at, now));
  const exact = useEverySecond((now) => exactTimeText(Date.parse(at), now));

  return (
    <ActionHint className="whitespace-nowrap tabular-nums" focusable hint={exact}>
      <time dateTime={at}>{text}</time>
    </ActionHint>
  );
}
