import type { LeadHeadDto } from "@huglead/shared/dtos";
import { CloseButton, Heading, Text } from "@huglead/ui";
import type { ChangeLead } from "../../hooks/useChangeLead";
import { leadPosition } from "../../lib/lead-position";
import { HumanDate } from "../HumanDate";
import { LeadPhoto } from "./LeadPhoto";
import { LeadStatusMenu } from "./LeadStatusMenu";

interface LeadPanelHeaderProps {
  changeLead: ChangeLead;
  lead: LeadHeadDto | undefined;
  onClose: () => void;
  onPickStatus: (leadId: string) => void;
  titleId: string;
}

export function LeadPanelHeader({
  changeLead,
  lead,
  onClose,
  onPickStatus,
  titleId,
}: Readonly<LeadPanelHeaderProps>) {
  const position = lead === undefined ? null : leadPosition(lead);

  return (
    <header className="flex items-start gap-3 px-4 pt-4.5 pb-5 sm:px-5">
      {lead === undefined ? (
        <span aria-hidden="true" className="skeleton size-12 flex-shrink-0 rounded-full" />
      ) : (
        <LeadPhoto className="size-12 text-base" lead={lead} />
      )}
      <div className="min-w-0 flex-1">
        <Heading className="text-lead/6 wrap-anywhere" id={titleId} level={2}>
          {lead?.name ?? "Lead"}
        </Heading>

        {lead === undefined ? null : (
          <>
            {position === null ? null : (
              <Text className="mt-0.5 wrap-anywhere text-fg-soft">{position}</Text>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-dense/4.75 text-fg-muted">
              <LeadStatusMenu
                align="start"
                changeLead={changeLead}
                lead={lead}
                onPick={onPickStatus}
              />
              <span className="tabular-nums">AI score {lead.score}</span>
              <span>
                Found <HumanDate format="past" hintPrefix="Found" value={lead.foundAt} />
              </span>
            </div>
          </>
        )}
      </div>
      <CloseButton className="-mt-0.5 -mr-1.5" onClick={onClose} />
    </header>
  );
}
