"use client";

import { FunnelIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import { Button } from "@huglead/ui";
import {
  targetingSuggestionRefusalText,
  type TargetingSuggestionRefusal,
} from "../../../lib/targeting-suggestion";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { DraftNote } from "../product/DraftNote";
import { DraftUndoNote } from "../product/DraftUndoNote";

const TITLE = "Choose who Huglead looks for";

interface TargetingSuggestionPanelProps {
  isAsking: boolean;
  isProfileWritten: boolean;
  // What became of a suggestion.
  note: string | null;
  onAsk: () => void;
  onUndo: (() => void) | null;
  refusal: TargetingSuggestionRefusal | null;
}

export function TargetingSuggestionPanel({
  isAsking,
  isProfileWritten,
  note,
  onAsk,
  onUndo,
  refusal,
}: Readonly<TargetingSuggestionPanelProps>) {
  const { slug } = useActiveOrganization();

  if (note !== null) {
    return onUndo === null ? (
      <DraftNote action={null} icon={FunnelIcon} text={note} />
    ) : (
      <DraftUndoNote icon={FunnelIcon} onUndo={onUndo} text={note} />
    );
  }

  if (!isProfileWritten) {
    return (
      <DraftNote
        action={
          <Button className="max-sm:w-full" href={routes.organizationProfile(slug)} size="sm">
            Open company profile
          </Button>
        }
        icon={FunnelIcon}
        text="Describe what you sell first. Then Huglead can suggest who to look for."
        title={TITLE}
      />
    );
  }

  return (
    <DraftNote
      action={
        <Button
          aria-busy={isAsking || undefined}
          className="max-sm:w-full"
          onClick={onAsk}
          size="sm"
          softDisabled={isAsking}
        >
          {isAsking ? "Suggesting\u2026" : "Suggest from my profile"}
        </Button>
      }
      icon={FunnelIcon}
      isProblem={refusal !== null}
      text={askText(isAsking, refusal)}
      title={TITLE}
    />
  );
}

function askText(isAsking: boolean, refusal: TargetingSuggestionRefusal | null): string {
  if (isAsking) {
    return "Reading your profile. This can take a minute.";
  }

  return refusal === null
    ? "Right now it looks for everyone who shows a need. It can suggest who to look for from your profile."
    : targetingSuggestionRefusalText[refusal];
}
