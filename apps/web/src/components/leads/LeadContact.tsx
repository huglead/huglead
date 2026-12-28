"use client";

import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { Button, cn, Text } from "@huglead/ui";
import type { ReactNode } from "react";
import { useContactSearchEnd } from "../../hooks/useContactSearchEnd";
import { useFindContact } from "../../hooks/useFindContact";
import { useInlineEditor } from "../../hooks/useInlineEditor";
import { useKeepFocus } from "../../hooks/useKeepFocus";
import { useRemoveContact } from "../../hooks/useRemoveContact";
import {
  type ContactLine,
  contactLineOf,
  emailNoteOf,
  findContactLabel,
  foundNoteOf,
  siteNoteOf,
} from "../../lib/lead-contact";
import { ContactEditor } from "./ContactEditor";
import { ContactEmail } from "./ContactEmail";
import { ContactForm } from "./ContactForm";

const SEARCHING = "Searching…";

interface LeadContactProps {
  lead: LeadDetailsDto;
  organizationId: string;
}

interface ContactActionProps extends LeadContactProps {
  action: ContactLine["action"];
  addButton: ReactNode;
  onFind: () => void;
}

interface FoundNoteProps extends LeadContactProps {
  note: string;
  onRemoved: () => void;
}

function ContactAction({
  action,
  addButton,
  lead: { contact, id: leadId },
  onFind,
  organizationId,
}: Readonly<ContactActionProps>) {
  const { isPending, mutate, status } = useFindContact({ leadId, organizationId });

  if (action === null || action === "add_details") {
    return action === null ? null : addButton;
  }

  const isSearching = isPending || action === "searching";
  const label = action === "retry" ? "Try again" : findContactLabel(contact);

  return (
    <Button
      color={action === "retry" ? "neutral" : "primary"}
      failedLabel="Try again"
      onClick={() => {
        onFind();
        mutate({});
      }}
      size="sm"
      status={isSearching ? "pending" : status === "error" ? "error" : "idle"}
      variant={action === "retry" ? "outline" : "secondary"}
    >
      {isSearching ? SEARCHING : label}
    </Button>
  );
}

function FoundNote({ lead, note, onRemoved, organizationId }: Readonly<FoundNoteProps>) {
  const { isPending, mutate, status } = useRemoveContact({ leadId: lead.id, organizationId });

  return (
    <div className="flex w-full flex-wrap items-baseline gap-x-1.5 text-dense/5 text-fg-muted">
      <span>{note}</span>
      <Button
        color="neutral"
        onClick={() => mutate(undefined, { onSuccess: onRemoved })}
        size="sm"
        softDisabled={isPending}
        variant="link"
      >
        {status === "error" ? "Try again" : "Not them?"}
      </Button>
    </div>
  );
}

export function LeadContact({ lead, organizationId }: Readonly<LeadContactProps>) {
  const { contact, contactSearch } = lead;
  const { email, isCompanyOnly, site } = contact;
  const { keepFocus, ref } = useKeepFocus<HTMLDivElement>();
  const emailEditor = useInlineEditor(ref);
  const form = useInlineEditor(ref);
  const line = contactLineOf(lead);
  const text = line?.text ?? null;
  const foundNote = foundNoteOf(contact);

  useContactSearchEnd({ contactSearch, onEnded: keepFocus, organizationId });

  if ([email, foundNote, line, site].every((shown) => shown === null)) {
    return null;
  }

  const addDetails = (
    <Button color="neutral" onClick={form.open} ref={form.triggerRef} size="sm" variant="outline">
      Add what you know
    </Button>
  );

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-2.5 gap-y-2 px-4 pt-2 pb-1.5 outline-none",
        "sm:pr-5 sm:pl-20.5",
      )}
      ref={ref}
      tabIndex={-1}
    >
      <Text className={cn(text === null ? "sr-only" : "text-fg-soft")} role="status">
        {text ?? (line?.action === "searching" ? SEARCHING : null)}
      </Text>
      {form.isOpen ? (
        <ContactForm lead={lead} onClose={form.close} organizationId={organizationId} />
      ) : emailEditor.isOpen ? (
        <ContactEditor
          field="email"
          lead={lead}
          onClose={emailEditor.close}
          organizationId={organizationId}
        />
      ) : (
        <>
          {email === null ? null : (
            <ContactEmail
              editRef={emailEditor.triggerRef}
              email={email}
              note={emailNoteOf(lead)}
              onEdit={isCompanyOnly ? null : emailEditor.open}
            />
          )}
          {site === null ? null : (
            <ContactEmail email={site.email} note={siteNoteOf(site)} onEdit={null} />
          )}
          {line === null ? null : (
            <div className="flex items-center gap-2.5">
              <ContactAction
                action={line.action}
                addButton={addDetails}
                lead={lead}
                onFind={keepFocus}
                organizationId={organizationId}
              />
              {line.canAddEmail ? (
                <Button
                  color="neutral"
                  onClick={emailEditor.open}
                  ref={emailEditor.triggerRef}
                  size="sm"
                  variant={line.action === null ? "outline" : "plain"}
                >
                  Add email
                </Button>
              ) : null}
            </div>
          )}
          {foundNote === null ? null : (
            <FoundNote
              lead={lead}
              note={foundNote}
              onRemoved={keepFocus}
              organizationId={organizationId}
            />
          )}
        </>
      )}
    </div>
  );
}
