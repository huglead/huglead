"use client";

import {
  ChevronDownIcon,
  DocumentDuplicateIcon,
  EnvelopeIcon,
  PaperAirplaneIcon,
} from "@heroicons/react/24/outline";
import { ButtonIcon, OptionsMenu } from "@huglead/ui";
import { type Ref, useState } from "react";
import { toast } from "sonner";
import { copyText } from "../../lib/clipboard";
import type { KnownEmail } from "../../lib/lead-contact";
import { mailtoHref } from "../../lib/lead-labels";

interface LeadEmailMenuProps {
  emails: readonly KnownEmail[];
  ref: Ref<HTMLButtonElement>;
  subject: string | null;
}

async function copyAddress(address: string): Promise<void> {
  if (await copyText(address)) {
    toast.success("Copied");
  } else {
    toast.error("Your browser blocked copying.");
  }
}

function EmailHeading({ address, note }: Readonly<KnownEmail>) {
  return (
    <>
      <span className="block text-dense/4.75 text-fg-muted">{address}</span>
      {note === null ? null : (
        <span className="mt-0.5 block text-chip/4.5 text-fg-subtle">{note}</span>
      )}
    </>
  );
}

export function LeadEmailMenu({ emails, ref, subject }: Readonly<LeadEmailMenuProps>) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <OptionsMenu
      aria-label="Email"
      groups={emails.map((email) => ({
        heading: <EmailHeading {...email} />,
        id: email.address,
        options: [
          {
            href: mailtoHref(email.address, subject),
            icon: <PaperAirplaneIcon aria-hidden="true" className="text-fg-muted" />,
            label: "Send an email",
          },
          {
            icon: <DocumentDuplicateIcon aria-hidden="true" className="text-fg-muted" />,
            label: "Copy email address",
            onPick: () => void copyAddress(email.address),
          },
        ],
      }))}
      onOpenChange={setIsOpen}
      trigger={
        <ButtonIcon active={isOpen} ref={ref} size="menu">
          <EnvelopeIcon aria-hidden="true" className="size-4.5 text-fg" />
          <ChevronDownIcon aria-hidden="true" className="size-3 stroke-2" />
        </ButtonIcon>
      }
    />
  );
}
