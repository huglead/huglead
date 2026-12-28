"use client";

import { CheckIcon, DocumentDuplicateIcon, EnvelopeIcon } from "@heroicons/react/24/outline";
import { time } from "@huglead/shared/constants";
import { ButtonIcon, cn, Link, Text } from "@huglead/ui";
import type { Ref } from "react";
import { type CopyOutcome, useCopyText } from "../../hooks/useCopyText";
import { EditButton } from "./EditButton";

interface ContactEmailProps {
  editRef?: Ref<HTMLButtonElement>;
  email: string;
  note: string | null;
  onEdit: (() => void) | null;
}

const COPIED_FOR_MS = 1.5 * time.ONE_SECOND;

const copyNotes: Record<CopyOutcome, string> = {
  copied: "Copied",
  idle: "",
  refused: "Your browser blocked copying. The email is selected, so copy it by hand.",
};

export function ContactEmail({ editRef = null, email, note, onEdit }: Readonly<ContactEmailProps>) {
  const { copy, outcome, textRef } = useCopyText<HTMLAnchorElement>({ copiedForMs: COPIED_FOR_MS });
  const Icon = outcome === "copied" ? CheckIcon : DocumentDuplicateIcon;

  return (
    <>
      <div className="max-w-full">
        <div className="flex items-start text-sm/5">
          <EnvelopeIcon
            aria-hidden="true"
            className="mt-0.5 mr-2.5 size-4 shrink-0 text-fg-muted"
          />
          <Link className="min-w-0 wrap-anywhere" href={`mailto:${email}`} ref={textRef}>
            {email}
          </Link>
          <ButtonIcon
            aria-label="Copy email"
            className="-my-1 ml-1 text-fg-subtle"
            onClick={() => void copy(email)}
          >
            <Icon aria-hidden="true" className="size-4" />
          </ButtonIcon>
          {onEdit === null ? null : <EditButton field="email" onClick={onEdit} ref={editRef} />}
        </div>
        {note === null ? null : (
          <Text className="mt-0.5 pl-6.5 text-dense/5 wrap-anywhere text-fg-muted">{note}</Text>
        )}
      </div>
      <Text
        className={cn(outcome === "refused" ? "w-full text-dense/4.5 text-fg-soft" : "sr-only")}
        role="status"
      >
        {copyNotes[outcome]}
      </Text>
    </>
  );
}
