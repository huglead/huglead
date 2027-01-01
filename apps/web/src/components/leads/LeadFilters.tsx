import { ChevronDownIcon, FunnelIcon, GlobeAltIcon } from "@heroicons/react/24/outline";
import type {
  AiScoreLevel,
  LeadListDto,
  ShownLeadStatus,
  SignalSource,
} from "@huglead/shared/dtos";
import {
  Button,
  Chip,
  Field,
  Label,
  LinkedInLogo,
  MultiSelect,
  Popover,
  RedditLogo,
  XLogo,
  type MultiSelectOption,
} from "@huglead/ui";
import type { ComponentType } from "react";
import {
  aiScoreLabels,
  leadStatusColors,
  leadStatusLabels,
  sourceNames,
} from "../../lib/lead-labels";
import {
  clearedLeadFilters,
  countLeadFilters,
  hasSeveralCampaigns,
  shownLeadStatuses,
  type LeadsView,
} from "../../lib/leads-view";
import { LeadFlames } from "./LeadFlames";

interface LeadFiltersProps {
  campaigns: LeadListDto["campaigns"];
  hasSequences: boolean;
  onChange: (
    change: Partial<Pick<LeadsView, "campaigns" | "scores" | "sources" | "statuses">>,
  ) => void;
  view: LeadsView;
}

interface SourceOption {
  icon: ComponentType<{ className?: string }>;
  label: string;
  value: SignalSource;
}

const STATUS_OPTIONS: readonly MultiSelectOption<ShownLeadStatus>[] = shownLeadStatuses.map(
  (status) => ({
    face: <Chip color={leadStatusColors[status]}>{leadStatusLabels[status]}</Chip>,
    label: leadStatusLabels[status],
    value: status,
  }),
);

const WITHOUT_SEQUENCES = STATUS_OPTIONS.filter(({ value }) => value !== "in_sequence");

const SCORES_BEST_FIRST: readonly AiScoreLevel[] = ["3", "2", "1"];

const SCORE_OPTIONS: readonly MultiSelectOption<AiScoreLevel>[] = SCORES_BEST_FIRST.map(
  (level) => ({
    face: (
      <>
        <LeadFlames level={level} />
        {aiScoreLabels[level]}
      </>
    ),
    label: aiScoreLabels[level],
    value: level,
  }),
);

const SOURCES: readonly SourceOption[] = [
  { icon: RedditLogo, label: sourceNames.reddit, value: "reddit" },
  { icon: XLogo, label: sourceNames.x, value: "x" },
  { icon: LinkedInLogo, label: sourceNames.linkedin, value: "linkedin" },
  { icon: GlobeAltIcon, label: "Web", value: "web" },
];

const SOURCE_OPTIONS: readonly MultiSelectOption<SignalSource>[] = SOURCES.map(
  ({ icon: Icon, label, value }) => ({
    face: (
      <>
        <Icon className="size-4 shrink-0" />
        {label}
      </>
    ),
    label,
    value,
  }),
);

export function LeadFilters({
  campaigns,
  hasSequences,
  onChange,
  view,
}: Readonly<LeadFiltersProps>) {
  const { scores, sources, statuses } = view;
  const count = countLeadFilters(view);

  return (
    <Popover
      aria-label="Filters"
      className="flex w-80 max-w-full flex-col gap-4"
      trigger={
        <Button size="dialog" variant="outline">
          <FunnelIcon />
          Filters
          {count === 0 ? null : (
            <Chip color="accent">
              {count}
              <span className="sr-only"> active</span>
            </Chip>
          )}
          <ChevronDownIcon />
        </Button>
      }
    >
      <Field>
        <Label>Status</Label>
        <MultiSelect
          onValuesChange={(next) => onChange({ statuses: next })}
          options={hasSequences ? STATUS_OPTIONS : WITHOUT_SEQUENCES}
          placeholder="All statuses"
          values={statuses}
        />
      </Field>
      <Field>
        <Label>AI score</Label>
        <MultiSelect
          onValuesChange={(next) => onChange({ scores: next })}
          options={SCORE_OPTIONS}
          placeholder="All scores"
          values={scores}
        />
      </Field>
      <Field>
        <Label>Source</Label>
        <MultiSelect
          onValuesChange={(next) => onChange({ sources: next })}
          options={SOURCE_OPTIONS}
          placeholder="All sources"
          values={sources}
        />
      </Field>
      {hasSeveralCampaigns({ campaigns }) ? (
        <Field>
          <Label>Campaign</Label>
          <MultiSelect
            onValuesChange={(next) => onChange({ campaigns: next })}
            options={campaigns.map(({ id, name }) => ({ label: name, value: id }))}
            placeholder="All campaigns"
            values={view.campaigns}
          />
        </Field>
      ) : null}
      {count === 0 ? null : (
        <Button
          className="self-start"
          onClick={() => onChange(clearedLeadFilters)}
          size="sm"
          variant="link"
        >
          Clear all
        </Button>
      )}
    </Popover>
  );
}
