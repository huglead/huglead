"use client";

import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { useId, type ReactNode, type Ref } from "react";
import { cn } from "../utils.js";
import { Field, FieldError, Label, labelStyles, RequiredMark } from "./Field.js";

export interface RadioCardOption {
  description?: string;
  label: string;
  meta?: string;
  value: string;
}

export interface RadioCardsProps {
  className?: string;
  error?: string;
  errorAction?: ReactNode;
  hideLabel?: boolean;
  label: ReactNode;
  onValueChange: (value: string) => void;
  options: readonly RadioCardOption[];
  ref?: Ref<HTMLElement>;
  required?: boolean;
  status?: ReactNode;
  value: string;
}

function describedBy(
  optionId: string,
  { description, meta }: Readonly<RadioCardOption>,
): string | undefined {
  const ids = [
    description === undefined ? null : `${optionId}-description`,
    meta === undefined ? null : `${optionId}-meta`,
  ].filter((id) => id !== null);

  return ids.length === 0 ? undefined : ids.join(" ");
}

export function RadioCards({
  className,
  error,
  errorAction,
  hideLabel = false,
  label,
  onValueChange,
  options,
  ref,
  required = false,
  status,
  value,
}: Readonly<RadioCardsProps>) {
  const id = useId();
  const chosen = options.find((option) => option.value === value) ?? options[0];

  return (
    <Field invalid={error !== undefined}>
      <div
        className={cn("flex items-center justify-between gap-3", hideLabel ? "sr-only" : "")}
        data-group-label=""
      >
        <div className={labelStyles}>
          <Label nativeLabel={false} render={<span />}>
            {label}
          </Label>
          {required ? <RequiredMark /> : null}
        </div>
        {status}
      </div>
      <RadioGroup
        aria-required={required}
        className={cn("grid gap-2.5", className)}
        onValueChange={(next: string) => onValueChange(next)}
        value={value}
      >
        {options.map((option) => (
          <Radio.Root
            aria-describedby={describedBy(`${id}-${option.value}`, option)}
            aria-labelledby={`${id}-${option.value}-label`}
            className={cn(
              "group/radio flex cursor-pointer items-start gap-2.75 rounded-control bg-bg-control",
              "px-3.5 ring ring-border-strong hover:ring-control-line",
              option.description === undefined ? "py-3.25" : "py-3",
              "transition-[background-color,box-shadow] duration-150 ease-quick",
              "data-checked:bg-accent-wash data-checked:ring-[1.5px] data-checked:ring-accent",
              "data-invalid:ring-danger",
              "data-disabled:cursor-not-allowed not-data-checked:data-disabled:bg-bg-elevated",
              "not-data-checked:data-disabled:hover:ring-border-strong",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
            )}
            key={option.value}
            ref={option === chosen ? ref : undefined}
            value={option.value}
          >
            <span
              className={cn(
                "mt-px grid size-4.5 shrink-0 place-items-center rounded-full bg-bg",
                "ring-[1.5px] ring-control-line",
                "group-data-checked/radio:bg-accent-fill group-data-checked/radio:ring-0",
              )}
            >
              <span className="size-1.75 rounded-full bg-accent-fg not-group-data-checked/radio:hidden" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span
                className={cn(
                  "text-sm/5 font-medium wrap-anywhere text-fg",
                  "group-data-disabled/radio:text-fg-muted",
                )}
                id={`${id}-${option.value}-label`}
              >
                {option.label}
              </span>
              {option.description === undefined ? null : (
                <span
                  className="text-dense/4.5 text-fg-muted"
                  id={`${id}-${option.value}-description`}
                >
                  {option.description}
                </span>
              )}
            </span>
            {option.meta === undefined ? null : (
              <span className="shrink-0 text-sm/5 text-fg-muted" id={`${id}-${option.value}-meta`}>
                {option.meta}
              </span>
            )}
          </Radio.Root>
        ))}
      </RadioGroup>
      <FieldError action={errorAction}>{error}</FieldError>
    </Field>
  );
}
