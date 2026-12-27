"use client";

import { GlobeAltIcon, SparklesIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import { Button } from "@huglead/ui";
import { websiteHost } from "../../../lib/company-profile-form";
import {
  profileDraftNote,
  writtenDraftNote,
  type ProfileDraftRefusal,
} from "../../../lib/profile-draft";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { DraftNote } from "../product/DraftNote";
import { DraftUndoNote } from "../product/DraftUndoNote";

interface ProfileDraftPanelProps {
  isFromWebsite: boolean;
  isHeld: boolean;
  isMissing: boolean;
  isSaved: boolean;
  isUnread: boolean;
  isWriting: boolean;
  onUndo: (() => void) | null;
  onWrite: () => void;
  refusal: ProfileDraftRefusal | null;
  website: string | null;
}

export function ProfileDraftPanel({
  isFromWebsite,
  isHeld,
  isMissing,
  isSaved,
  isUnread,
  isWriting,
  onUndo,
  onWrite,
  refusal,
  website,
}: Readonly<ProfileDraftPanelProps>) {
  const { slug } = useActiveOrganization();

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

  if (onUndo !== null) {
    return (
      <DraftUndoNote
        icon={GlobeAltIcon}
        onUndo={onUndo}
        text={writtenDraftNote({ host, isFromWebsite, isHeld, isSaved })}
      />
    );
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
          onClick={onWrite}
          size="sm"
          softDisabled={isWriting}
          variant={isOffer ? "solid" : "outline"}
        >
          <SparklesIcon />
          {isWriting ? "Writing\u2026" : idleLabel}
        </Button>
      }
      icon={GlobeAltIcon}
      {...profileDraftNote({ host, isUnread, isWriting, refusal })}
    />
  );
}
