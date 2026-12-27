"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { productLimits } from "@huglead/shared/constants";
import type { LeadDetailsDto } from "@huglead/shared/dtos";
import type { EditLeadContactBody } from "@huglead/shared/validators";
import { Button, cn, Description, Input, LabeledField, Text } from "@huglead/ui";
import { notifyManager } from "@tanstack/react-query";
import { type KeyboardEvent, useId, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { useEditLead } from "../../hooks/useEditLead";
import { useFindContact } from "../../hooks/useFindContact";
import {
  contactFormSchema,
  type ContactFormValues,
  contactFormValuesOf,
  hasSuggestedProfile,
  searchNeedsOf,
  TOO_LITTLE_TO_SEARCH,
} from "../../lib/contact-form";
import {
  contactErrorOf,
  contactFieldTexts,
  findContactLabel,
  isProfileUnavailable,
  isTooLittleToSearch,
} from "../../lib/lead-contact";

interface ContactFormProps {
  lead: LeadDetailsDto;
  onClose: () => void;
  organizationId: string;
}

/** Asks for what the reader knows, so that a search can start or their words are kept. */
export function ContactForm({ lead, onClose, organizationId }: Readonly<ContactFormProps>) {
  const { contact, id: leadId } = lead;
  const fieldId = useId();
  const [problem, setProblem] = useState<string | null>(null);
  const editLead = useEditLead({ leadId, organizationId });
  const findContact = useFindContact({ leadId, organizationId });
  const isPending = editLead.isPending || findContact.isPending;
  const {
    formState: { errors },
    handleSubmit,
    register,
    setError,
    setFocus,
  } = useForm<ContactFormValues, unknown, EditLeadContactBody>({
    defaultValues: contactFormValuesOf(contact),
    resolver: useMemo(() => zodResolver(contactFormSchema(contact)), [contact]),
  });

  const answered = {
    onError: (err: Error) => {
      if (isProfileUnavailable(err)) {
        setError("profile", { message: contactErrorOf(err) }, { shouldFocus: true });
        return;
      }

      setProblem(isTooLittleToSearch(err) ? TOO_LITTLE_TO_SEARCH : contactErrorOf(err));
      setFocus("profile");
    },
    // What was saved is shown first, so the focus goes to a button that stays.
    onSuccess: () => notifyManager.schedule(onClose),
  };
  const send = async ({ mutate }: typeof findContact) => {
    if (!isPending) {
      await handleSubmit((details) => mutate(details, answered))();
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Escape") {
      // The panel stays open: only the form closes.
      event.preventDefault();

      if (!isPending) {
        onClose();
      }
    }
  };

  return (
    <form
      className="flex w-full flex-col gap-3.5"
      noValidate
      onInput={() => setProblem(null)}
      onKeyDown={handleKeyDown}
      onSubmit={(event) => {
        event.preventDefault();
        void send(findContact);
      }}
    >
      <LabeledField
        error={errors.profile?.message}
        htmlFor={`${fieldId}-profile`}
        label="LinkedIn or X profile"
      >
        <Input
          autoCapitalize="none"
          autoComplete="off"
          autoFocus
          id={`${fieldId}-profile`}
          maxLength={productLimits.account.MAX_LENGTH}
          placeholder={contactFieldTexts.linkedinUrl.example}
          spellCheck={false}
          type="text"
          {...register("profile")}
        />
        {hasSuggestedProfile(contact) ? (
          <Description>From their bio. Check that it's them.</Description>
        ) : null}
      </LabeledField>
      <LabeledField error={errors.name?.message} htmlFor={`${fieldId}-name`} label="Full name">
        <Input
          autoComplete="off"
          id={`${fieldId}-name`}
          maxLength={productLimits.leadName.MAX_LENGTH}
          type="text"
          {...register("name")}
        />
      </LabeledField>
      {contact.canTypeCompany ? (
        <LabeledField
          error={errors.company?.message}
          htmlFor={`${fieldId}-company`}
          label="Company"
        >
          <Input
            autoComplete="off"
            id={`${fieldId}-company`}
            maxLength={productLimits.leadCompany.MAX_LENGTH}
            placeholder={contactFieldTexts.company.example}
            type="text"
            {...register("company")}
          />
        </LabeledField>
      ) : null}
      <Text
        aria-live="polite"
        className={cn("text-dense/4.5", problem === null ? "text-fg-muted" : "text-danger")}
      >
        {problem ?? searchNeedsOf(lead)}
      </Text>
      <div className="flex flex-wrap items-center gap-1">
        <Button
          failedLabel="Try again"
          softDisabled={editLead.isPending}
          status={findContact.status}
          type="submit"
        >
          {findContactLabel(contact)}
        </Button>
        <Button
          color="neutral"
          failedLabel="Try again"
          onClick={() => void send(editLead)}
          softDisabled={findContact.isPending}
          status={editLead.status}
          variant="plain"
        >
          Only save
        </Button>
      </div>
    </form>
  );
}
