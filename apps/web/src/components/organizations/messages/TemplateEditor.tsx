"use client";

import { productLimits, type TemplateVariable } from "@huglead/shared/constants";
import type { MessageStyleDto } from "@huglead/shared/dtos";
import { templateToken } from "@huglead/shared/utils";
import { InfoHint, Input, LabeledField, Text, Textarea } from "@huglead/ui";
import { useRef } from "react";
import type { MessageStyleForm } from "../../../hooks/useMessageStyleForm";
import type { TemplateCoverage, TemplateDraft } from "../../../lib/message-style";
import { savesOnEnter } from "../../forms/AutosaveField";
import { AutosaveRetry } from "../../forms/AutosaveRetry";
import { AutosaveStatus } from "../../forms/AutosaveStatus";
import { Note } from "../../Note";
import { InsertVariableMenu } from "./InsertVariableMenu";
import { TemplateHelp } from "./TemplateHelp";

const SUBJECT_ID = "message-subject";
const TEXT_ID = "message-template";
const { MAX_LENGTH, SUBJECT_MAX_LENGTH } = productLimits.messageTemplate;

interface TemplateEditorProps {
  canManage: boolean;
  coverage: TemplateCoverage | null;
  form: MessageStyleForm;
  style: MessageStyleDto;
  subjectProblem: string | null;
  textProblem: string | null;
}

export function TemplateEditor({
  canManage,
  coverage,
  form: { autosave, changeTemplate, saveOf, template },
  style,
  subjectProblem,
  textProblem,
}: Readonly<TemplateEditorProps>) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const lastFocused = useRef<keyof TemplateDraft | null>(null);

  const insert = (variable: TemplateVariable) => {
    const isSubject = lastFocused.current === "subject";
    const input = isSubject ? subjectRef.current : textareaRef.current;

    if (input !== null) {
      const { length } = input.value;
      const hasCaret = lastFocused.current !== null;
      const start = hasCaret ? (input.selectionStart ?? length) : length;
      const end = hasCaret ? (input.selectionEnd ?? length) : length;

      input.focus();
      input.setRangeText(templateToken(variable), start, end, "end");
      changeTemplate({ [isSubject ? "subject" : "text"]: input.value });
    }
  };

  const rememberFocus = (field: keyof TemplateDraft) => {
    lastFocused.current = field;
  };

  const subjectSave = saveOf("subject");
  const textSave = saveOf("text");

  return (
    <div className="flex min-w-0 flex-col gap-3" {...autosave.area}>
      <LabeledField
        error={subjectProblem ?? subjectSave.error ?? undefined}
        errorAction={<AutosaveRetry autosave={subjectSave} fieldRef={subjectRef} />}
        htmlFor={SUBJECT_ID}
        info={
          <InfoHint about="Email subject">
            If a detail in it is unknown, the email has no subject.
          </InfoHint>
        }
        label="Email subject"
        status={<AutosaveStatus status={subjectSave.status} />}
      >
        <Input
          id={SUBJECT_ID}
          maxLength={SUBJECT_MAX_LENGTH}
          onChange={(event) => changeTemplate({ subject: event.target.value })}
          onFocus={() => rememberFocus("subject")}
          onKeyDown={savesOnEnter(autosave)}
          placeholder="Late payments at {company}"
          ref={subjectRef}
          value={template.subject}
        />
      </LabeledField>

      <LabeledField
        error={textProblem ?? textSave.error ?? undefined}
        errorAction={<AutosaveRetry autosave={textSave} fieldRef={textareaRef} />}
        htmlFor={TEXT_ID}
        info={canManage ? <TemplateHelp /> : undefined}
        label="Your template"
        required
        status={<AutosaveStatus status={textSave.status} />}
      >
        <Textarea
          aria-required
          id={TEXT_ID}
          maxLength={MAX_LENGTH}
          onChange={(event) => changeTemplate({ text: event.target.value })}
          onFocus={() => rememberFocus("text")}
          placeholder="Hey, saw your post about this. How are you handling it today?"
          ref={textareaRef}
          rows={9}
          value={template.text}
        />
      </LabeledField>

      <div
        className="flex items-center justify-between gap-3"
        onMouseDown={(event) => event.preventDefault()}
      >
        {canManage ? <InsertVariableMenu onInsert={insert} style={style} /> : null}
        <Text className="ml-auto text-dense/4.5 text-fg-muted tabular-nums">
          {template.text.length} / {MAX_LENGTH}
        </Text>
      </div>

      {coverage === null ? null : <TemplateCoverageNote coverage={coverage} />}
    </div>
  );
}

interface TemplateCoverageNoteProps {
  coverage: TemplateCoverage;
}

function TemplateCoverageNote({
  coverage: { gaps, isReaching, summary },
}: Readonly<TemplateCoverageNoteProps>) {
  const details =
    gaps.length === 0
      ? null
      : `${gaps.join(". ")}. Those leads get no message, never one with a gap.`;

  return (
    <div role="status">
      {isReaching ? (
        <>
          <Text className="font-medium text-fg">{summary}</Text>
          {details === null ? null : <Text className="mt-0.5 text-fg-muted">{details}</Text>}
        </>
      ) : (
        <Note tone="warning">
          {summary} {details}
        </Note>
      )}
    </div>
  );
}
