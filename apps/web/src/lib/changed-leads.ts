import { productLimits } from "@huglead/shared/constants";
import type {
  LeadDetailsDto,
  LeadHeadDto,
  LeadStatus,
  LeadSummaryDto,
  RejectionCode,
  RejectLeadBody,
} from "@huglead/shared/dtos";
import { visibleTextSchema } from "@huglead/shared/validators";

export interface ChangedLead {
  changedAt: number;
  index: number;
  lead: LeadSummaryDto;
}

export interface FetchedList {
  fetchedAt: number;
  leads: readonly LeadSummaryDto[];
  start: number;
}

export const rejectionLabels: Record<RejectionCode, string> = {
  wrong_role: "Not the right role",
  wrong_industry: "Wrong industry",
  wrong_location: "Not a good location",
};

type DecidedLead = LeadHeadDto & Partial<Pick<LeadDetailsDto, "sequence">>;

const { MAX_LENGTH: NOTE_MAX_LENGTH } = productLimits.rejectionNote;
const NoteSchema = visibleTextSchema(NOTE_MAX_LENGTH);

const NOT_REJECTABLE: ReadonlySet<LeadStatus> = new Set(["hidden", "rejected", "won"]);

export function canReject(status: LeadStatus): boolean {
  return !NOT_REJECTABLE.has(status);
}

export function rejectionReasonOf({
  rejectionCode,
  rejectionReason,
}: Pick<LeadHeadDto, "rejectionCode" | "rejectionReason">): RejectLeadBody["reason"] {
  return rejectionCode ?? (rejectionReason === null ? null : "other");
}

export function rejectionNoteProblem(text: string): string | null {
  if (NoteSchema.safeParse(text).success) {
    return null;
  }

  return text.trim().length > NOTE_MAX_LENGTH
    ? `Use at most ${String(NOTE_MAX_LENGTH)} characters.`
    : "Write a reason.";
}

export function addChangedLead(
  changed: readonly ChangedLead[],
  { leads: shown, start }: Pick<FetchedList, "leads" | "start">,
  { id, rejectionCode, rejectionReason, sequence, status }: DecidedLead,
  changedAt: number,
): ChangedLead[] {
  const others = changed.filter(({ lead }) => lead.id !== id);
  const index = shown.findIndex((lead) => lead.id === id);
  const lead = shown[index];

  return lead === undefined
    ? others
    : [
        ...others,
        {
          changedAt,
          index: start + index,
          lead: {
            ...lead,
            ...(sequence !== undefined && { isInSequence: sequence?.isRunning === true }),
            rejectionCode,
            rejectionReason,
            status,
          },
        },
      ];
}

export function withChangedLeads(
  { fetchedAt, leads, start }: FetchedList,
  changed: readonly ChangedLead[],
): LeadSummaryDto[] {
  const newer = new Map(
    changed.flatMap(({ changedAt, lead }) => (changedAt > fetchedAt ? [[lead.id, lead]] : [])),
  );
  const listed = new Set(leads.map(({ id }) => id));
  const kept = changed
    .filter(
      ({ lead }) => !listed.has(lead.id) && (lead.status === "rejected" || newer.has(lead.id)),
    )
    .toSorted((left, right) => left.index - right.index);
  const shown = leads.map((lead) => newer.get(lead.id) ?? lead);

  for (const { index, lead } of kept) {
    shown.splice(Math.max(0, index - start), 0, lead);
  }

  return shown;
}
