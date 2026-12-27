"use client";

import { productLimits } from "@huglead/shared/constants";
import type { LeadDetailsDto } from "@huglead/shared/dtos";
import type { EditLeadContactBody } from "@huglead/shared/validators";
import { Button, ErrorMessage, Field, Input } from "@huglead/ui";
import { notifyManager } from "@tanstack/react-query";
import { type KeyboardEvent, type SubmitEvent, useRef, useState } from "react";
import { useEditLead } from "../../hooks/useEditLead";
import {
  contactChangeOf,
  contactErrorOf,
  type ContactField,
  contactFieldTexts,
  contactTextOf,
} from "../../lib/lead-contact";

export interface ContactEditorProps {
  field: ContactField;
  inputClassName?: string;
  lead: LeadDetailsDto;
  onClose: () => void;
  organizationId: string;
}

const maxLengths: Record<ContactField, number> = {
  company: productLimits.leadCompany.MAX_LENGTH,
  email: productLimits.leadEmail.MAX_LENGTH,
  linkedinUrl: productLimits.account.MAX_LENGTH,
  name: productLimits.leadName.MAX_LENGTH,
  position: productLimits.leadPosition.MAX_LENGTH,
  xUrl: productLimits.account.MAX_LENGTH,
};
const ADDRESSES: ReadonlySet<ContactField> = new Set(["email", "linkedinUrl", "xUrl"]);

/** One detail of a person as an input, in the place where it is shown. */
export function ContactEditor({
  field,
  inputClassName,
  lead,
  onClose,
  organizationId,
}: Readonly<ContactEditorProps>) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => contactTextOf(lead, field));
  const [problem, setProblem] = useState<string | null>(null);
  const { isPending, mutate, status } = useEditLead({ leadId: lead.id, organizationId });
  const isAddress = ADDRESSES.has(field);
  const { example, label } = contactFieldTexts[field];

  const showProblem = (found: string) => {
    setProblem(found);
    inputRef.current?.focus();
  };

  const save = (changes: EditLeadContactBody) => {
    if (!isPending) {
      mutate(changes, {
        onError: (err) => showProblem(contactErrorOf(err)),
        // The new value is shown first, so the focus goes to a button that stays.
        onSuccess: () => notifyManager.schedule(onClose),
      });
    }
  };

  const cancel = () => {
    if (!isPending) {
      onClose();
    }
  };

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const change = contactChangeOf(lead, field, text);

    if (change.problem !== null) {
      showProblem(change.problem);
    } else if (change.changes === null) {
      onClose();
    } else {
      save(change.changes);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Escape") {
      // The panel stays open: only the editor closes.
      event.preventDefault();
      cancel();
    }
  };

  return (
    <form
      // The buttons under the input stay clear of the panel's sticky footer.
      className="flex min-w-0 flex-1 flex-col gap-2 pb-1.5 [&_input]:scroll-mb-36"
      noValidate
      onKeyDown={handleKeyDown}
      onSubmit={handleSubmit}
    >
      <Field className={inputClassName} invalid={problem !== null}>
        <Input
          aria-label={label}
          autoCapitalize={isAddress ? "none" : undefined}
          autoComplete="off"
          autoFocus
          inputMode={field === "email" ? "email" : undefined}
          maxLength={maxLengths[field]}
          onChange={(event) => {
            setProblem(null);
            setText(event.target.value);
          }}
          onFocus={(event) => event.target.select()}
          placeholder={example}
          ref={inputRef}
          spellCheck={isAddress ? false : undefined}
          type="text"
          value={text}
        />
        {problem === null ? null : <ErrorMessage match>{problem}</ErrorMessage>}
      </Field>
      <div className="flex items-center gap-1">
        <Button failedLabel="Try again" size="sm" status={status} type="submit">
          Save
        </Button>
        <Button color="neutral" onClick={cancel} size="sm" softDisabled={isPending} variant="plain">
          Cancel
        </Button>
        {lead.contact.edited[field] === null ? null : (
          <Button
            className="ml-auto"
            color="neutral"
            onClick={() => save({ [field]: null })}
            size="sm"
            softDisabled={isPending}
            variant="plain"
          >
            Reset
          </Button>
        )}
      </div>
    </form>
  );
}
