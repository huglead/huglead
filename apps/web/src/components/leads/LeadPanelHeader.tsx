import type { LeadDetailsDto, LeadHeadDto } from "@huglead/shared/dtos";
import { ActionHint, cn, Heading, Text } from "@huglead/ui";
import type { ChangeLead } from "../../hooks/useChangeLead";
import { aiScoreLevel, aiScoreText } from "../../lib/ai-score";
import { aiScoreLabels } from "../../lib/lead-labels";
import { leadPosition, missingPositionAndCompany } from "../../lib/lead-position";
import { HumanDate } from "../HumanDate";
import { OrganizationTile } from "../OrganizationTile";
import { EditableLine } from "./EditableLine";
import { LeadContact } from "./LeadContact";
import { LeadFlames } from "./LeadFlames";
import { LeadPhoto } from "./LeadPhoto";
import { LeadStatusMenu } from "./LeadStatusMenu";

interface LeadPanelHeaderProps {
  changeLead: ChangeLead;
  details: LeadDetailsDto | undefined;
  lead: LeadHeadDto | undefined;
  onPickStatus: (leadId: string) => void;
  organizationId: string;
  showsCampaign: boolean;
  titleId: string;
}

interface PanelPhotoProps {
  lead: LeadHeadDto;
}

function PanelPhoto({ lead }: Readonly<PanelPhotoProps>) {
  const { company, companyLogoUrl, hasPerson, name } = lead;

  return (
    <span className="relative flex shrink-0">
      <LeadPhoto className="size-12 text-base" lead={lead} />
      {hasPerson && companyLogoUrl !== null ? (
        <OrganizationTile
          className="absolute -right-1 -bottom-1 size-5 text-kbd ring-2 ring-bg-dialog"
          logoUrl={companyLogoUrl}
          name={company ?? name}
        />
      ) : null}
    </span>
  );
}

function AiScoreText({ score }: Readonly<{ score: number }>) {
  const level = aiScoreLevel(score);

  return (
    <ActionHint className="items-center gap-1.5 tabular-nums" hint={aiScoreLabels[level]}>
      <LeadFlames level={level} />
      {aiScoreText(level)}
    </ActionHint>
  );
}

export function LeadPanelHeader({
  changeLead,
  details,
  lead,
  onPickStatus,
  organizationId,
  showsCampaign,
  titleId,
}: Readonly<LeadPanelHeaderProps>) {
  const name = lead?.name ?? "Lead";
  const position = lead === undefined ? null : leadPosition(lead);

  return (
    <>
      <header
        className={cn(
          "z-20 flex items-start gap-3.5 bg-bg-dialog px-4 pt-4.5 pb-1.5 sm:px-5",
          "[@media(min-height:30rem)]:sticky [@media(min-height:30rem)]:top-0",
          "after:absolute after:inset-x-0 after:top-full after:h-2",
          "after:bg-linear-to-b after:from-bg-dialog after:to-transparent",
        )}
      >
        {lead === undefined ? (
          <span aria-hidden="true" className="skeleton size-12 flex-shrink-0 rounded-full" />
        ) : (
          <PanelPhoto lead={lead} />
        )}
        <div className="min-w-0 flex-1">
          <EditableLine
            className="pr-24 *:[button]:-mt-0.5"
            field="name"
            inputClassName="pr-24"
            lead={details}
            organizationId={organizationId}
            whileEditing={
              <Heading className="sr-only" id={titleId} level={2}>
                {name}
              </Heading>
            }
          >
            <Heading className="min-w-0 text-lead/6 wrap-anywhere" id={titleId} level={2}>
              {name}
            </Heading>
          </EditableLine>
          {lead === undefined ? null : (
            <div className="mt-0.5">
              <EditableLine field="position" lead={details} organizationId={organizationId}>
                <Text
                  className={cn(
                    "min-w-0 wrap-anywhere",
                    position === null ? "text-fg-muted" : "text-fg-soft",
                  )}
                >
                  {position ?? missingPositionAndCompany(lead)}
                </Text>
              </EditableLine>
            </div>
          )}
        </div>
      </header>

      {details === undefined ? null : (
        <LeadContact lead={details} organizationId={organizationId} />
      )}

      <div
        className={cn(
          "flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 pt-2 pb-5 sm:pr-5 sm:pl-20.5",
          "text-dense/4.75 text-fg-muted",
        )}
      >
        {lead === undefined ? null : (
          <>
            <LeadStatusMenu
              align="start"
              changeLead={changeLead}
              lead={lead}
              onPick={onPickStatus}
            />
            <AiScoreText score={lead.score} />
            <span>
              Found <HumanDate format="past" hintPrefix="Found" value={lead.foundAt} />
            </span>
            {showsCampaign ? (
              <span className="min-w-0 wrap-anywhere">{lead.campaign.name}</span>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
