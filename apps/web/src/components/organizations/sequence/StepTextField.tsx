"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { templateVariables, type TemplateVariable } from "@huglead/shared/constants";
import type { SequenceLeadsDto } from "@huglead/shared/dtos";
import { longestLengthOf, sequenceLimits, type SequenceField } from "@huglead/shared/sequence";
import { templateToken } from "@huglead/shared/utils";
import {
  Button,
  cn,
  ErrorMessage,
  Field,
  Input,
  Label,
  OptionsMenu,
  Text,
  Textarea,
} from "@huglead/ui";
import { useRef } from "react";
import { gapHint } from "../../../lib/sequence-words";
import { templateVariableLabels } from "../../../lib/template-labels";

interface StepTextFieldProps {
  error: string | null;
  isCode?: boolean;
  label: string;
  leads: SequenceLeadsDto;
  limit: number;
  name: SequenceField;
  onChange: (text: string) => void;
  onLeave: () => void;
  rows?: number;
  value: string;
}

export function StepTextField({
  error,
  isCode = false,
  label,
  leads,
  limit,
  name,
  onChange,
  onLeave,
  rows,
  value,
}: Readonly<StepTextFieldProps>) {
  const maxLength = isCode ? limit : limit * sequenceLimits.SAVED_TEXT_FACTOR;
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const hasCaret = useRef(false);

  const insert = (variable: TemplateVariable) => {
    const { current: area } = areaRef;
    const token = templateToken(variable);

    if (area === null) {
      return;
    }

    const { length } = area.value;
    const start = hasCaret.current ? area.selectionStart : length;
    const end = hasCaret.current ? area.selectionEnd : length;

    if (length - (end - start) + token.length <= maxLength) {
      area.setRangeText(token, start, end, "end");
      onChange(area.value);
    }
  };

  const shared = {
    maxLength,
    name,
    onBlur: onLeave,
    value,
  };

  return (
    <Field className={cn(isCode ? "min-h-0 flex-1" : "")} invalid={error !== null}>
      <Label className={cn(rows === undefined ? "" : "sr-only")}>{label}</Label>
      {rows === undefined ? (
        <Input {...shared} autoComplete="off" onChange={(event) => onChange(event.target.value)} />
      ) : (
        <Textarea
          {...shared}
          className={cn(
            "scrollbar-subtle",
            isCode ? "flex-1 font-mono text-chip/4.75" : "max-sm:text-row/5.5",
          )}
          onChange={(event) => onChange(event.target.value)}
          onFocus={() => {
            hasCaret.current = true;
          }}
          ref={areaRef}
          rows={rows}
          spellCheck={!isCode}
        />
      )}
      {error === null ? null : (
        <ErrorMessage className="whitespace-pre-line" match>
          {error}
        </ErrorMessage>
      )}
      {rows === undefined ? null : (
        <div className="flex items-center justify-between gap-3">
          <OptionsMenu
            align="start"
            className="w-72 max-w-(--available-width)"
            focusAfterPick={() => areaRef.current}
            options={templateVariables.map((variable) => ({
              hint: gapHint(variable, leads),
              label: templateVariableLabels[variable],
              onPick: () => insert(variable),
            }))}
            sideOffset={6}
            trigger={
              <Button color="neutral" size="sm" variant="outline">
                <PlusIcon aria-hidden="true" />
                Insert variable
              </Button>
            }
          />
          {isCode ? null : (
            <TextLength length={longestLengthOf(value, leads.longest)} limit={limit} />
          )}
        </div>
      )}
    </Field>
  );
}

interface TextLengthProps {
  length: number;
  limit: number;
}

function TextLength({ length, limit }: Readonly<TextLengthProps>) {
  return (
    <Text
      className={cn(
        "ml-auto text-dense/4.5 tabular-nums",
        length > limit ? "text-danger" : "text-fg-muted",
      )}
    >
      {length} / {limit}
    </Text>
  );
}
