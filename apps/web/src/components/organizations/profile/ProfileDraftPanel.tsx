"use client";

import { GlobeAltIcon, SparklesIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import { Button } from "@huglead/ui";
import type { useWrittenProfile } from "../../../hooks/useWrittenProfile";
import { websiteHost } from "../../../lib/company-profile-form";
import { profileDraftNote, writtenDraftNote } from "../../../lib/profile-draft";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { DraftNote } from "../product/DraftNote";
import { DraftUndoNote } from "../product/DraftUndoNote";

interface ProfileDraftPanelProps {
  isHeld: boolean;
  isMissing: boolean;
  isUnread: boolean;
  profile: ReturnType<typeof useWrittenProfile>;
  website: string | null;
}

export function ProfileDraftPanel({
  isHeld,
  isMissing,
  isUnread,
  profile,
  website,
}: Readonly<ProfileDraftPanelProps>) {
  const { slug } = useActiveOrganization();
  const { isWriting, refusal, undo, write, written } = profile;

  if (website === null) {
    return (
      <DraftNote
        action={
          <Button
            className="max-sm:w-full"
            color="neutral"
            href={routes.organizationSettings(slug)}
            size="sm"
            variant="outline"
          >
            Add your website
          </Button>
        }
        icon={GlobeAltIcon}
        text="With your website, Huglead can write this for you."
      />
    );
  }

  const host = websiteHost(website);

  const writtenNote =
    written === null
      ? null
      : writtenDraftNote({
          host,
          isFromWebsite: written.draft.fromWebsite,
          isHeld,
          outcome: written.outcome,
        });

  if (writtenNote !== null && undo !== null) {
    return <DraftUndoNote icon={GlobeAltIcon} onUndo={undo} text={writtenNote} />;
  }

  const isOffer = isMissing && !isUnread;
  const idleLabel = isUnread ? "Try again" : "Write it from my website";

  return (
    <DraftNote
      action={
        <Button
          aria-busy={isWriting || undefined}
          className="max-sm:w-full"
          color={isOffer ? "primary" : "neutral"}
          onClick={write}
          size="sm"
          softDisabled={isWriting}
          variant={isOffer ? "solid" : "outline"}
        >
          <SparklesIcon />
          {isWriting ? "Writing\u2026" : idleLabel}
        </Button>
      }
      icon={GlobeAltIcon}
      {...(writtenNote === null
        ? profileDraftNote({ host, isUnread, isWriting, refusal })
        : { text: writtenNote })}
    />
  );
}
