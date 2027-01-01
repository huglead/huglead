"use client";

import { productLimits } from "@huglead/shared/constants";
import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { Button, cn, Description, Input, LabeledField, Modal, Text } from "@huglead/ui";
import { notifyManager } from "@tanstack/react-query";
import { type SubmitEvent, useEffect, useId, useRef, useState } from "react";
import { useEditLead } from "../../hooks/useEditLead";
import {
  contactEditsOf,
  contactFieldsOf,
  type ContactFormOpener,
  type ContactTexts,
  firstContactFieldOf,
  refusedProfilesOf,
  suggestedTextsOf,
} from "../../lib/contact-form";
import {
  contactErrorOf,
  type ContactField,
  contactFieldTexts,
  contactTextOf,
} from "../../lib/lead-contact";
import { DIALOG_WIDTH_WIDE } from "../dialog-width";
import { DialogBody, DialogHeader } from "../DialogLayout";

interface EditDetailsDialogProps {
  lead: LeadDetailsDto;
  onClose: () => void;
  opener: ContactFormOpener;
  organizationId: string;
}

const MAX_LENGTHS: Record<ContactField, number> = {
  company: productLimits.leadCompany.MAX_LENGTH,
  email: productLimits.leadEmail.MAX_LENGTH,
  linkedinUrl: productLimits.account.MAX_LENGTH,
  location: productLimits.leadLocation.MAX_LENGTH,
  name: productLimits.leadName.MAX_LENGTH,
  position: productLimits.leadPosition.MAX_LENGTH,
  xUrl: productLimits.account.MAX_LENGTH,
};
const ADDRESSES: ReadonlySet<ContactField> = new Set(["email", "linkedinUrl", "xUrl"]);

export function EditDetailsDialog({
  lead,
  onClose,
  opener,
  organizationId,
}: Readonly<EditDetailsDialogProps>) {
  const formId = useId();
  const titleId = useId();
  const saveRef = useRef<HTMLButtonElement>(null);
  const [suggested] = useState(() => suggestedTextsOf(lead, opener));
  const [firstField] = useState(() => firstContactFieldOf(lead, opener));
  const [typed, setTyped] = useState<ContactTexts>(suggested);
  const [problems, setProblems] = useState<ContactTexts>({});
  const [failure, setFailure] = useState<string | null>(null);
  const { isPending, mutate } = useEditLead({ leadId: lead.id, organizationId });
  const fields = contactFieldsOf(lead);

  useEffect(() => {
    if (failure !== null) {
      saveRef.current?.focus();
    }
  }, [failure]);

  const showProblems = (found: ContactTexts) => {
    const first = fields.find((field) => found[field] !== undefined);
    setProblems(found);

    if (first !== undefined) {
      document.getElementById(`${formId}-${first}`)?.focus();
    }

    return first !== undefined;
  };

  const close = () => {
    if (!isPending) {
      onClose();
    }
  };

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { changes, problems: found } = contactEditsOf(lead, typed);

    if (isPending || showProblems(found)) {
      return;
    }

    setFailure(null);

    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }

    mutate(changes, {
      onError: (err) => {
        if (!showProblems(refusedProfilesOf(err, changes))) {
          setFailure(contactErrorOf(err));
        }
      },
      onSuccess: () => notifyManager.schedule(onClose),
    });
  };

  return (
    <Modal labelledBy={titleId} onClose={close} width={DIALOG_WIDTH_WIDE}>
      <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={handleSubmit}>
        <DialogHeader
          closeDisabled={isPending}
          onClose={close}
          title="Edit details"
          titleId={titleId}
        />
        <DialogBody>
          <div className="grid gap-3.5 sm:grid-cols-2">
            {fields.map((field) => {
              const { example, label } = contactFieldTexts[field];
              const isAddress = ADDRESSES.has(field);
              const text = typed[field] ?? contactTextOf(lead, field);

              return (
                <LabeledField
                  error={problems[field]}
                  htmlFor={`${formId}-${field}`}
                  key={field}
                  label={label}
                >
                  <Input
                    autoCapitalize={isAddress ? "none" : undefined}
                    autoComplete="off"
                    autoFocus={field === firstField}
                    id={`${formId}-${field}`}
                    inputMode={field === "email" ? "email" : undefined}
                    maxLength={MAX_LENGTHS[field]}
                    onChange={(event) => {
                      setTyped({ ...typed, [field]: event.target.value });
                      setProblems({ ...problems, [field]: undefined });
                      setFailure(null);
                    }}
                    placeholder={example}
                    readOnly={isPending}
                    spellCheck={isAddress ? false : undefined}
                    type="text"
                    value={text}
                  />
                  {text === suggested[field] ? (
                    <Description>From their bio. Check that it's them.</Description>
                  ) : null}
                </LabeledField>
              );
            })}
          </div>
          <Text
            className={cn(failure === null ? "sr-only" : "text-dense/4.5 text-danger")}
            role="status"
          >
            {failure}
          </Text>
          <div className="flex justify-end gap-1 pt-1">
            <Button color="neutral" disabled={isPending} onClick={close} variant="plain">
              Cancel
            </Button>
            <Button
              ref={saveRef}
              status={isPending ? "pending" : failure === null ? "idle" : "error"}
              type="submit"
            >
              {failure === null ? "Save" : "Try again"}
            </Button>
          </div>
        </DialogBody>
      </form>
    </Modal>
  );
}
