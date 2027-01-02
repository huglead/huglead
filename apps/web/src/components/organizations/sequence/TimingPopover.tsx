"use client";

import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { ChevronDownIcon, ClockIcon } from "@heroicons/react/24/outline";
import type { SequenceStep } from "@huglead/shared/dtos";
import {
  longestWaits,
  waitInUnit,
  waitText,
  type SequenceWaitUnit,
} from "@huglead/shared/sequence";
import { Button, cn, Popover, Select, Stepper } from "@huglead/ui";
import type { ReactNode } from "react";

type Wait = SequenceStep["wait"];

const UNITS: readonly SequenceWaitUnit[] = ["minutes", "hours", "days"];
const EN_DASH = "\u2013";

interface TimingPopoverProps {
  onChange: (wait: Wait) => void;
  wait: Wait;
}

export function TimingPopover({ onChange, wait }: Readonly<TimingPopoverProps>) {
  const text = waitText(wait);
  const { kind, max, min, n, unit } = wait;
  const longest = longestWaits[unit];
  const units = <UnitSelect onChange={onChange} wait={wait} />;

  return (
    <Popover
      align="start"
      aria-label="Timing"
      className="p-1.5"
      sideOffset={6}
      trigger={
        <Button aria-label={`${text}, change the timing`} size="inset" variant="inset">
          <ClockIcon aria-hidden="true" />
          <span className="tabular-nums">{text}</span>
          <ChevronDownIcon aria-hidden="true" className="size-3!" />
        </Button>
      }
    >
      <RadioGroup
        aria-label="How long to wait"
        className="flex w-max max-w-full flex-col gap-0.5"
        onValueChange={(next: Wait["kind"]) => onChange({ ...wait, kind: next })}
        value={kind}
      >
        <TimingChoice kind="now" label="Right away" />
        <TimingChoice kind="fixed" label="Specific time">
          {kind === "fixed" ? (
            <>
              <Stepper
                label="Time"
                max={longest}
                min={1}
                onValueChange={(next) => onChange({ ...wait, n: next })}
                value={n}
              />
              {units}
            </>
          ) : null}
        </TimingChoice>
        <TimingChoice kind="random" label="Random time">
          {kind === "random" ? (
            <>
              <Stepper
                label="From"
                max={max - 1}
                min={1}
                onValueChange={(next) => onChange({ ...wait, min: next })}
                value={min}
              />
              <span className="text-fg-muted">{EN_DASH}</span>
              <Stepper
                label="To"
                max={longest}
                min={min + 1}
                onValueChange={(next) => onChange({ ...wait, max: next })}
                value={max}
              />
              {units}
            </>
          ) : null}
        </TimingChoice>
      </RadioGroup>
    </Popover>
  );
}

interface TimingChoiceProps {
  children?: ReactNode;
  kind: Wait["kind"];
  label: string;
}

function TimingChoice({ children = null, kind, label }: Readonly<TimingChoiceProps>) {
  return (
    <div
      className={cn(
        "rounded-control transition-colors duration-150 ease-quick",
        "not-has-data-checked:hover:bg-bg-popover-hover has-data-checked:bg-accent-wash",
      )}
    >
      <Radio.Root
        className={cn(
          "group/radio flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-control px-2.5",
          "text-left text-sm/5 font-medium pointer-coarse:min-h-11",
          "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
        )}
        value={kind}
      >
        <span
          className={cn(
            "grid size-4.5 shrink-0 place-items-center rounded-full bg-bg",
            "ring-[1.5px] ring-control-line",
            "group-data-checked/radio:bg-accent-fill group-data-checked/radio:ring-0",
          )}
        >
          <span className="size-1.75 rounded-full bg-accent-fg not-group-data-checked/radio:hidden" />
        </span>
        {label}
      </Radio.Root>
      {children === null ? null : (
        <div
          className="flex flex-wrap items-center gap-2 pr-2.5 pb-2.5 pl-9.5 max-sm:pl-2.5"
          onKeyDown={(event) => {
            if (event.key.startsWith("Arrow")) {
              event.stopPropagation();
            }
          }}
          role="presentation"
        >
          {children}
        </div>
      )}
    </div>
  );
}

interface UnitSelectProps {
  onChange: (wait: Wait) => void;
  wait: Wait;
}

function UnitSelect({ onChange, wait }: Readonly<UnitSelectProps>) {
  return (
    <Select
      aria-label="Unit"
      className="h-9 w-24.5 rounded-control font-medium"
      onValueChange={(next) => {
        const unit = UNITS.find((other) => other === next);

        if (unit !== undefined) {
          onChange(waitInUnit(wait, unit));
        }
      }}
      options={UNITS.map((unit) => ({ label: unit, value: unit }))}
      size="sm"
      value={wait.unit}
    />
  );
}
