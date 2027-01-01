"use client";

import { CodeBracketIcon, SparklesIcon } from "@heroicons/react/24/outline";
import { limits } from "@huglead/shared/constants";
import type { SequenceLeadsDto, SequenceStep } from "@huglead/shared/dtos";
import {
  sequenceLimits,
  type SequenceEntry,
  type SequenceField,
  type SequenceProblem,
} from "@huglead/shared/sequence";
import { Button, cn, SegmentedControl, Switch, Text } from "@huglead/ui";
import { useId } from "react";
import type { SequenceDesk } from "../../../hooks/useSequenceDesk";
import { emailPreview } from "../../../lib/email-preview";
import { errorIn } from "../../../lib/sequence-words";
import { EmailFrame } from "./EmailFrame";
import { StepTextField } from "./StepTextField";

type WrittenStep = Extract<SequenceStep, { mode: "ai" | "own" }>;

const EMAIL_ROWS = 10;
const TEXT_ROWS = 6;
const { MAX_TEXT_LENGTH } = sequenceLimits;

interface StepTextsProps {
  desk: SequenceDesk;
  entry: SequenceEntry;
  leads: SequenceLeadsDto;
  onEditHtml: () => void;
  problems: readonly SequenceProblem[];
}

export function StepTexts({ entry, ...props }: Readonly<StepTextsProps>) {
  const { context, step } = entry;

  if (!("mode" in step)) {
    return null;
  }

  return (
    <>
      {step.type === "connect" ? <NoteSwitch desk={props.desk} step={step} /> : null}
      {step.type === "connect" && !step.note ? null : (
        <>
          <SegmentedControl
            label="Who writes it"
            onValueChange={(mode) => props.desk.changeStep(step.id, { mode })}
            options={[
              { icon: SparklesIcon, label: "Huglead writes it", value: "ai" },
              { label: "My own text", value: "own" },
            ]}
            value={step.mode}
          />
          {step.mode === "own" ? (
            <OwnTexts {...props} step={step} threadId={context.threadId} />
          ) : null}
        </>
      )}
    </>
  );
}

interface NoteSwitchProps {
  desk: SequenceDesk;
  step: Extract<SequenceStep, { type: "connect" }>;
}

function NoteSwitch({ desk, step: { id, note } }: Readonly<NoteSwitchProps>) {
  const labelId = useId();

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-0.5">
        <span className="text-label/5 font-medium text-fg-soft" id={labelId}>
          Add a note
        </span>
        <Text className="text-dense/4.5 text-fg-muted">
          Free LinkedIn accounts: {limits.MAX_INVITATION_NOTES_PER_MONTH} a month
        </Text>
      </div>
      <Switch
        aria-labelledby={labelId}
        checked={note}
        onCheckedChange={(isOn) => desk.changeStep(id, { note: isOn })}
      />
    </div>
  );
}

interface OwnTextsProps extends Omit<StepTextsProps, "entry"> {
  step: WrittenStep;
  threadId: string | null;
}

function OwnTexts({ desk, leads, onEditHtml, problems, step, threadId }: Readonly<OwnTextsProps>) {
  const isEmail = step.type === "email" || step.type === "followup";
  const fieldOf = (field: Extract<SequenceField, "subject" | "text">) => ({
    error: errorIn(problems, field),
    leads,
    name: field,
    onChange: (text: string) => desk.changeStep(step.id, { [field]: text }, field),
    onLeave: desk.leaveField,
  });

  return (
    <>
      {step.type === "email" ? (
        <StepTextField
          {...fieldOf("subject")}
          label="Subject"
          limit={MAX_TEXT_LENGTH.subject}
          value={step.subject}
        />
      ) : null}
      {isEmail ? (
        <SegmentedControl
          label="Format"
          onValueChange={(format) => desk.changeStep(step.id, { format })}
          options={[
            { label: "Text", value: "text" },
            { label: "HTML", value: "html" },
          ]}
          value={step.format}
        />
      ) : null}
      {isEmail && step.format === "html" ? (
        <HtmlEmail
          error={errorIn(problems, "html")}
          onEdit={onEditHtml}
          page={emailPreview({ leads, step, steps: desk.steps(), threadId }).page}
        />
      ) : (
        <StepTextField
          {...fieldOf("text")}
          label={step.type === "connect" ? "Your note" : "Your text"}
          limit={MAX_TEXT_LENGTH[limitOf(step)]}
          rows={isEmail ? EMAIL_ROWS : TEXT_ROWS}
          value={step.text}
        />
      )}
    </>
  );
}

function limitOf({ type }: WrittenStep): keyof typeof MAX_TEXT_LENGTH {
  switch (type) {
    case "connect":
      return "note";
    case "followup":
      return "email";
    default:
      return type;
  }
}

interface HtmlEmailProps {
  error: string | null;
  onEdit: () => void;
  page: string;
}

function HtmlEmail({ error, onEdit, page }: Readonly<HtmlEmailProps>) {
  return (
    <div className="group/mail relative flex flex-col items-start gap-2.5">
      <EmailFrame
        className={cn(
          "h-[clamp(150px,100dvh-574px,240px)] w-full rounded-control ring",
          error === null ? "ring-border-strong group-hover/mail:ring-control-line" : "ring-danger",
        )}
        isSmall
        page={page}
      />
      {error === null ? null : (
        <Text className="text-dense/4.5 whitespace-pre-line text-danger" role="alert">
          {error}
        </Text>
      )}
      <Button color="neutral" onClick={onEdit} size="sm" stretched variant="outline">
        <CodeBracketIcon aria-hidden="true" />
        Edit HTML
      </Button>
    </div>
  );
}
