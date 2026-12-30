"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { canPostAt } from "@huglead/shared/utils";
import { ButtonIcon, Select } from "@huglead/ui";
import { type ComponentType, type KeyboardEvent, type RefObject, useState } from "react";
import {
  calendarDays,
  clockTime,
  longDayName,
  monthOf,
  monthTitle,
  weekdayName,
} from "../../lib/content-calendar";
import { dayKey, isDayOpen, onDay, timesOn } from "../../lib/post-times";

const DAYS_A_WEEK = 7;
const WEEKDAY_LETTERS = 2;

const STEPS: ReadonlyMap<string, number> = new Map([
  ["ArrowDown", DAYS_A_WEEK],
  ["ArrowLeft", -1],
  ["ArrowRight", 1],
  ["ArrowUp", -DAYS_A_WEEK],
]);

interface PostTimePickerProps {
  at: Date;
  busy: ReadonlySet<string>;
  now: Date;
  onPick: (at: Date) => void;
  pickedDayRef: RefObject<HTMLButtonElement | null>;
}

interface MonthButtonProps {
  icon: ComponentType<{ className?: string }>;
  label: string;
  month: Date | null;
  onShow: (month: Date) => void;
}

function MonthButton({ icon: Icon, label, month, onShow }: Readonly<MonthButtonProps>) {
  return (
    <ButtonIcon
      aria-label={label}
      onClick={() => {
        if (month !== null) {
          onShow(month);
        }
      }}
      size="base"
      softDisabled={month === null}
    >
      <Icon className="size-4" />
    </ButtonIcon>
  );
}

function stepDay(event: KeyboardEvent<HTMLDivElement>): void {
  const days = [...event.currentTarget.querySelectorAll("button")];
  const index = days.findIndex((day) => day === document.activeElement);
  const step = STEPS.get(event.key);
  const next = step === undefined ? undefined : days[index + step];

  if (step !== undefined) {
    event.preventDefault();
  }

  if (next !== undefined && !next.disabled) {
    next.focus();
  }
}

export function PostTimePicker({
  at,
  busy,
  now,
  onPick,
  pickedDayRef,
}: Readonly<PostTimePickerProps>) {
  const thisMonth = monthOf(now);
  const pickedMonth = monthOf(at);
  const [month, setMonth] = useState(pickedMonth < thisMonth ? thisMonth : pickedMonth);
  const days = calendarDays(month, now, []);
  const open = days.filter(({ date, isInMonth }) => isInMonth && isDayOpen(date, now));
  const picked = open.find(({ date }) => dayKey(date) === dayKey(at));
  const tabbable = picked ?? open[0];
  const slots = timesOn(at);
  const previousMonth = month <= thisMonth ? null : monthOf(month, -1);
  const nextMonth = isDayOpen(monthOf(month, 1), now) ? monthOf(month, 1) : null;
  const times = slots.some((slot) => slot.getTime() === at.getTime())
    ? slots
    : [...slots, at].toSorted((one, other) => one.getTime() - other.getTime());

  return (
    <>
      <div className="flex h-8 items-center justify-between pl-2.5">
        <span aria-live="polite" className="text-sm/5 font-semibold">
          {monthTitle(month)}
        </span>
        <span className="flex">
          <MonthButton
            icon={ChevronLeftIcon}
            label="Previous month"
            month={previousMonth}
            onShow={setMonth}
          />
          <MonthButton
            icon={ChevronRightIcon}
            label="Next month"
            month={nextMonth}
            onShow={setMonth}
          />
        </span>
      </div>
      <div
        aria-hidden="true"
        className="mt-1.5 grid grid-cols-7 text-center text-xs/6 text-fg-muted"
      >
        {days.slice(0, DAYS_A_WEEK).map(({ date }) => (
          <span key={date.getDay()}>{weekdayName(date).slice(0, WEEKDAY_LETTERS)}</span>
        ))}
      </div>
      <div aria-label="Day" className="grid grid-cols-7 gap-y-0.5" onKeyDown={stepDay} role="group">
        {days.map((day) => {
          const { date, isInMonth } = day;
          const isPicked = dayKey(date) === dayKey(at);
          const isBusy = busy.has(dayKey(date));

          return isInMonth ? (
            <ButtonIcon
              active={isPicked}
              aria-label={isBusy ? `${longDayName(date)}, has a post` : longDayName(date)}
              aria-pressed={isPicked}
              className="mx-auto"
              disabled={!open.includes(day)}
              key={date.getTime()}
              onClick={() => onPick(onDay(date, at, now))}
              ref={day === tabbable ? pickedDayRef : undefined}
              size="md"
              tabIndex={day === tabbable ? 0 : -1}
              variant="day"
            >
              {date.getDate()}
              {isBusy ? (
                <span className="absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full bg-current opacity-60" />
              ) : null}
            </ButtonIcon>
          ) : (
            <span key={date.getTime()} />
          );
        })}
      </div>
      <div className="mt-3.5 flex items-center justify-between border-t border-border pt-3.5 pl-2.5 text-sm/5 text-fg-soft">
        <span aria-hidden="true">Time</span>
        <Select
          aria-label="Time"
          className="h-9 w-34 pr-3 pl-3.5 tabular-nums"
          onValueChange={(value) => {
            if (value !== null) {
              onPick(new Date(value));
            }
          }}
          options={times.map((time) => ({
            disabled: !canPostAt(time, now),
            label: clockTime(time),
            value: time.toISOString(),
          }))}
          value={at.toISOString()}
        />
      </div>
    </>
  );
}
