"use client";

import { formatCalendarDate, formatExactDatetime, formatRelativeDate } from "@huglead/shared/utils";
import { ActionHint } from "@huglead/ui";
import { useFormatNow } from "../hooks/useNowTick";

export type HumanDateFormat = "calendar" | "past" | "relative";

interface HumanDateTextProps {
  format: HumanDateFormat;
  value: string;
}

interface HumanDateProps extends HumanDateTextProps {
  focusable?: boolean;
  hintPrefix?: string;
}

function humanDateText(format: HumanDateFormat, value: string, now: number): string {
  switch (format) {
    case "calendar":
      return formatCalendarDate(value, now);
    case "past":
      return formatRelativeDate(value, Math.max(now, Date.parse(value)));
    case "relative":
      return formatRelativeDate(value, now);
  }
}

export function HumanDateText({ format, value }: Readonly<HumanDateTextProps>) {
  const now = useFormatNow();

  return <time dateTime={value}>{humanDateText(format, value, now)}</time>;
}

export function HumanDate({
  focusable = false,
  format,
  hintPrefix,
  value,
}: Readonly<HumanDateProps>) {
  const exact = formatExactDatetime(value);

  return (
    <ActionHint
      className="inline"
      focusable={focusable}
      hint={hintPrefix === undefined ? exact : `${hintPrefix} ${exact}`}
    >
      <HumanDateText format={format} value={value} />
    </ActionHint>
  );
}
