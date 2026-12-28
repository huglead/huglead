import { Select as BaseSelect } from "@base-ui/react/select";
import { CheckIcon, ChevronDownIcon, ChevronUpDownIcon } from "@heroicons/react/24/outline";
import type { ReactNode, Ref } from "react";
import { cn } from "../utils.js";
import { Chip } from "./Chip.js";
import { listOptionStyles, listPopupStyles } from "./popup-styles.js";
import { selectBoxStyles, selectSizeStyles, type SelectSize } from "./select-styles.js";

type SelectVariant = "box" | "row" | "text";

export interface SelectOption {
  badge?: string;
  description?: string;
  disabled?: boolean;
  hint?: string;
  label: string;
  leading?: ReactNode;
  value: string;
}

export interface SelectProps {
  alignItemWithTrigger?: boolean;
  "aria-label"?: string;
  children?: ReactNode;
  className?: string;
  defaultValue?: string;
  disabled?: boolean;
  id?: string;
  name?: string;
  onValueChange?: (value: string | null) => void;
  options: SelectOption[];
  placeholder?: string;
  positionerClassName?: string;
  prefix?: string;
  ref?: Ref<HTMLButtonElement>;
  required?: boolean;
  size?: SelectSize;
  value?: string | null;
  variant?: SelectVariant;
}

const variantStyles: Record<SelectVariant, string> = {
  box: selectBoxStyles,
  row: cn(
    "gap-0.75 rounded-chip font-medium text-fg-soft hover:text-fg",
    "md:w-full md:gap-2 md:rounded-control-sm md:bg-bg-control md:pr-2.5 md:pl-3 md:font-normal",
    "md:text-fg md:ring md:ring-border-strong md:hover:ring-control-line",
    "md:disabled:hover:ring-border-strong",
    "md:focus-visible:ring-2 md:focus-visible:ring-accent",
    "md:data-popup-open:ring-2 md:data-popup-open:ring-accent",
  ),
  text: cn("gap-1 px-1.5 font-medium text-fg-soft hover:text-fg"),
};

interface SelectTriggerIconProps {
  variant: SelectVariant;
}

function SelectTriggerIcon({ variant }: Readonly<SelectTriggerIconProps>) {
  if (variant === "text") {
    return <ChevronDownIcon className="size-3.5 text-fg-muted" />;
  }

  return variant === "row" ? (
    <>
      <ChevronDownIcon className="size-3.5 text-fg-muted md:hidden" />
      <ChevronUpDownIcon className="size-4 text-fg-muted max-md:hidden" />
    </>
  ) : (
    <ChevronUpDownIcon className="size-4 text-fg-muted" />
  );
}

interface SelectTriggerValueProps {
  options: SelectOption[];
  placeholder?: string;
}

function SelectTriggerValue({ options, placeholder }: Readonly<SelectTriggerValueProps>) {
  if (!options.some((option) => option.leading !== undefined || option.badge !== undefined)) {
    return <BaseSelect.Value className="min-w-0 truncate" placeholder={placeholder} />;
  }

  return (
    <BaseSelect.Value className="flex min-w-0 items-center gap-1.5">
      {(selected: unknown) => {
        const option = options.find((candidate) => candidate.value === selected);

        return option === undefined ? (
          placeholder
        ) : (
          <>
            {option.leading}
            <span className="truncate">{option.label}</span>
            {option.badge === undefined ? null : <Chip color="accent">{option.badge}</Chip>}
          </>
        );
      }}
    </BaseSelect.Value>
  );
}

export function Select({
  alignItemWithTrigger = false,
  "aria-label": ariaLabel,
  className,
  defaultValue,
  disabled,
  id,
  name,
  onValueChange,
  options,
  placeholder,
  positionerClassName,
  prefix,
  ref,
  required,
  size = "md",
  value,
  variant = "box",
}: Readonly<SelectProps>) {
  return (
    <BaseSelect.Root
      items={options}
      value={value}
      defaultValue={defaultValue}
      onValueChange={(v) => onValueChange?.(v)}
      id={id}
      name={name}
      disabled={disabled}
      required={required}
    >
      <BaseSelect.Trigger
        aria-label={ariaLabel}
        className={cn(
          "inline-flex cursor-pointer items-center justify-between outline-none",
          "transition-[background-color,box-shadow,opacity] duration-150 ease-quick",
          selectSizeStyles[size],
          variantStyles[variant],
          "focus-visible:ring-2 focus-visible:ring-accent",
          "data-popup-open:ring-2 data-popup-open:ring-accent",
          "disabled:cursor-not-allowed disabled:opacity-60",
          "data-invalid:ring-danger data-placeholder:text-fg-subtle",
          className,
        )}
        ref={ref}
      >
        {prefix === undefined ? null : (
          <span className="font-normal text-fg-muted max-sm:hidden">{prefix}</span>
        )}
        <SelectTriggerValue options={options} placeholder={placeholder} />
        <BaseSelect.Icon className="flex shrink-0">
          <SelectTriggerIcon variant={variant} />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner
          align={variant === "text" ? "end" : "center"}
          alignItemWithTrigger={alignItemWithTrigger}
          className={cn("z-200", positionerClassName)}
          sideOffset={8}
        >
          <BaseSelect.Popup
            className={cn(
              listPopupStyles,
              variant === "box" ? "max-w-(--anchor-width) wrap-anywhere" : null,
            )}
          >
            {options.map((option) => (
              <BaseSelect.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                className={cn(
                  listOptionStyles,
                  "justify-between data-selected:bg-accent-wash data-selected:font-medium",
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 items-center gap-2">
                    {option.leading}
                    <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
                    {option.badge === undefined ? null : <Chip color="accent">{option.badge}</Chip>}
                  </span>
                  {option.description === undefined ? null : (
                    <span className="w-0 min-w-full text-dense/4.5 font-normal text-fg-muted">
                      {option.description}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {option.hint === undefined ? null : (
                    <span className="text-dense font-normal text-fg-muted">{option.hint}</span>
                  )}
                  <BaseSelect.ItemIndicator className="flex">
                    <CheckIcon className="size-4 text-accent" />
                  </BaseSelect.ItemIndicator>
                </span>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
