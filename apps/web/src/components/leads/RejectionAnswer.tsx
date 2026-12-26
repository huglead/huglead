"use client";

import {
  BuildingOffice2Icon,
  MapPinIcon,
  PencilSquareIcon,
  UserIcon,
} from "@heroicons/react/24/outline";
import { type LeadHeadDto, type RejectionCode, RejectionCodeSchema } from "@huglead/shared/dtos";
import { Button, Chip, cn, Presence, Text } from "@huglead/ui";
import { useState } from "react";
import type { ChangeLead } from "../../hooks/useChangeLead";
import { rejectionLabels, rejectionReasonOf } from "../../lib/changed-leads";
import { RejectionNoteDialog } from "./RejectionNoteDialog";

interface RejectionAnswerProps {
  changeLead: ChangeLead;
  lead: Pick<LeadHeadDto, "name" | "rejectionCode" | "rejectionReason">;
  onUndone: () => void;
}

const REASON_ICONS: Record<RejectionCode, typeof UserIcon> = {
  wrong_role: UserIcon,
  wrong_industry: BuildingOffice2Icon,
  wrong_location: MapPinIcon,
};

export function RejectionAnswer({ changeLead, lead, onUndone }: Readonly<RejectionAnswerProps>) {
  const { change, pendingRejection, statusOf } = changeLead;
  const { name, rejectionReason } = lead;
  const [isWriting, setIsWriting] = useState(false);
  const chosen = pendingRejection === undefined ? rejectionReasonOf(lead) : pendingRejection.reason;
  const isOther = chosen === "other";
  const failed = statusOf("reject") === "error" && !isWriting;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div aria-label={`Why ${name} is not a fit`} className="contents" role="group">
        {RejectionCodeSchema.options.map((reason) => {
          const Icon = REASON_ICONS[reason];
          const isChosen = reason === chosen;

          return (
            <Chip
              aria-pressed={isChosen}
              color={isChosen ? "accent" : "neutral"}
              key={reason}
              onClick={() =>
                change({ rejection: { reason: isChosen ? null : reason }, type: "reject" })
              }
            >
              <Icon aria-hidden="true" />
              {rejectionLabels[reason]}
            </Chip>
          );
        })}
        <Chip
          aria-haspopup="dialog"
          aria-pressed={isOther}
          color={isOther ? "accent" : "neutral"}
          onClick={() => setIsWriting(true)}
        >
          <PencilSquareIcon aria-hidden="true" />
          Other
        </Chip>
      </div>
      <Button
        color="neutral"
        failedLabel="Try again"
        onClick={() => change({ type: "undo_rejection" }, { onSuccess: onUndone })}
        size="xs"
        status={statusOf("undo_rejection")}
        variant="plain"
      >
        Undo
      </Button>
      <Text className={cn(failed ? "text-fg-soft" : "sr-only")} role="status">
        {failed ? "The reason wasn't saved. Try again." : ""}
      </Text>
      <Presence>
        {isWriting ? (
          <RejectionNoteDialog
            changeLead={changeLead}
            name={name}
            note={isOther ? (rejectionReason ?? "") : ""}
            onClose={() => setIsWriting(false)}
          />
        ) : null}
      </Presence>
    </div>
  );
}
