"use client";

import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { ActionHint, ButtonIcon, cn, Text } from "@huglead/ui";
import { useRef, useState } from "react";
import { useContactSearchEnd } from "../../hooks/useContactSearchEnd";
import { useFindContact } from "../../hooks/useFindContact";
import { contactSlotOf, knownEmailsOf } from "../../lib/lead-contact";
import { type ProfileLink, profileLinksOf } from "../../lib/profile-links";
import { ContactSlot } from "./ContactSlot";
import { LeadEmailMenu } from "./LeadEmailMenu";
import { signalSourceIcons } from "./signal-source-icons";

interface LeadContactProps {
  isNarrow: boolean;
  lead: LeadDetailsDto;
  onEdit: () => void;
  organizationId: string;
}

function ProfileIcon({ label, network, url }: Readonly<ProfileLink>) {
  const Icon = signalSourceIcons[network];

  return (
    <ActionHint hint={label}>
      <ButtonIcon
        aria-label={label}
        href={url}
        rel="noopener noreferrer"
        size="base"
        target="_blank"
      >
        <span className="grid size-4.5 place-items-center text-fg">
          <Icon className={cn(network === "x" ? "size-3.5" : "size-4")} />
        </span>
      </ButtonIcon>
    </ActionHint>
  );
}

export function LeadContact({
  isNarrow,
  lead,
  onEdit,
  organizationId,
}: Readonly<LeadContactProps>) {
  const { contact, contactSearch, id: leadId, messages, name, profiles } = lead;
  const { isError, isPending, mutate } = useFindContact({ leadId, organizationId });
  const [refusedFor, setRefusedFor] = useState<typeof contact.edited | null>(null);
  const [announced, setAnnounced] = useState<string | null>(null);
  const emailRef = useRef<HTMLButtonElement>(null);

  const isRefused = isError && refusedFor === contact.edited && contactSearch === "available";
  const search = isPending ? "searching" : isRefused ? "failed" : contactSearch;
  const slot = contactSlotOf({ ...lead, contactSearch: search });
  const emails = knownEmailsOf(lead);
  const links = profileLinksOf(profiles, name);

  useContactSearchEnd({
    contactSearch: search,
    onEnded: () => {
      setAnnounced(slot === null && contact.email !== null ? "Email found." : (slot?.text ?? null));

      if (document.activeElement === document.body) {
        emailRef.current?.focus({ preventScroll: true });
      }
    },
    organizationId,
  });

  if (slot === null && emails.length === 0 && links.length === 0) {
    return null;
  }

  const hasIcons = emails.length > 0 || links.length > 0;

  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-0.5",
        isNarrow
          ? cn("ml-auto", hasIcons ? "-mr-1.5" : "")
          : "after:mx-1.5 after:h-4 after:w-px after:bg-border-strong",
      )}
    >
      <Text className="sr-only" role="status">
        {announced}
      </Text>
      {slot === null ? null : (
        <span className={cn("flex", hasIcons ? "mr-1" : "")}>
          <ContactSlot
            isCrowded={isNarrow && emails.length + links.length > 1}
            isNarrow={isNarrow}
            isSearching={search === "searching"}
            onEdit={onEdit}
            onFind={() => {
              setAnnounced("Searching…");
              mutate({}, { onError: () => setRefusedFor(contact.edited) });
            }}
            slot={slot}
          />
        </span>
      )}
      {emails.length === 0 ? null : (
        <LeadEmailMenu
          emails={emails}
          ref={emailRef}
          subject={messages.find(({ channel }) => channel === "email")?.subject ?? null}
        />
      )}
      {links.map((link) => (
        <ProfileIcon key={link.network} {...link} />
      ))}
    </div>
  );
}
