"use client";

import { ErrorMessage, Field, Input, Label, RequiredMark } from "@huglead/ui";
import type { UseFormRegisterReturn } from "react-hook-form";

interface LabeledNameFieldProps {
  autoComplete: string;
  error?: string;
  label: string;
  registration: UseFormRegisterReturn;
}

export function LabeledNameField({
  autoComplete,
  error,
  label,
  registration,
}: Readonly<LabeledNameFieldProps>) {
  return (
    <Field invalid={error !== undefined}>
      <div className="text-label/5 font-medium text-fg-soft">
        <Label>{label}</Label>
        <RequiredMark />
      </div>
      <Input aria-required autoComplete={autoComplete} type="text" {...registration} />
      {error !== undefined ? <ErrorMessage match>{error}</ErrorMessage> : null}
    </Field>
  );
}
