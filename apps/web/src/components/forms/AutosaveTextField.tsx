"use client";

import { Input, LabeledField, type InputProps } from "@huglead/ui";
import { useId } from "react";
import type { Autosave } from "../../hooks/useAutosave";
import { AutosaveField, savesOnEnter } from "./AutosaveField";

interface AutosaveTextFieldProps extends Pick<
  InputProps,
  | "autoCapitalize"
  | "autoComplete"
  | "inputMode"
  | "maxLength"
  | "placeholder"
  | "readOnly"
  | "spellCheck"
> {
  autosave: Autosave<string>;
  label: string;
  required?: boolean;
}

export function AutosaveTextField({
  autosave,
  label,
  required = false,
  ...input
}: Readonly<AutosaveTextFieldProps>) {
  const id = useId();

  return (
    <AutosaveField autosave={autosave}>
      {({ ref, ...slots }) => (
        <LabeledField htmlFor={id} label={label} required={required} {...slots}>
          <Input
            aria-required={required}
            id={id}
            onChange={(event) => autosave.change(event.target.value)}
            onKeyDown={savesOnEnter(autosave)}
            ref={ref}
            type="text"
            value={autosave.value}
            {...input}
          />
        </LabeledField>
      )}
    </AutosaveField>
  );
}
