import {
  type LeadEvent,
  type LeadEventType,
  type LeadStatus,
  type LeadWithContext,
  repositories,
} from "@huglead/db";
import { type SettableLeadStatus, SettableLeadStatusSchema } from "@huglead/shared/dtos";
import { enqueue } from "./enqueue.js";
import { continueWork, recordOutcome } from "./outcomes.js";

type Step = Exclude<SettableLeadStatus, "rejected">;

interface StepsUpTo {
  events: readonly LeadEvent[];
  leftAt: Date;
}

const UPDATE_TRIES = 3;
const AFTER_UPDATE = { delaySeconds: 10 };
const STEPS: ReadonlyArray<LeadEventType | LeadStatus> = [
  "ready",
  "contacted",
  "replied",
  "meeting",
  "won",
];

function isRecorded(events: readonly LeadEvent[], step: LeadEventType): boolean {
  return events.some(({ type }) => type === step);
}

async function stepsUpTo(
  { id: leadId, statusChangedAt }: LeadWithContext,
  step: Step,
): Promise<StepsUpTo> {
  const events = await repositories.leadEvent.listByLeadId(leadId);
  const later = events.filter(
    ({ type }) => type === "rejected" || STEPS.indexOf(type) > STEPS.indexOf(step),
  );

  if (later.length > 0) {
    await repositories.leadEvent.deleteByTypes(
      leadId,
      later.map(({ type }) => type),
    );
  }

  return {
    events: events.filter((event) => !later.includes(event)),
    leftAt: later[0]?.createdAt ?? statusChangedAt,
  };
}

async function moveBack(
  lead: LeadWithContext,
  step: Step,
  { events, leftAt }: StepsUpTo,
): Promise<boolean> {
  const { id: leadId, messages, organizationId } = lead;
  const wasReady = isRecorded(events, "ready") || Object.keys(messages).length > 0;
  const status = step === "ready" && !wasReady ? "new" : step;

  if (lead.status === "rejected") {
    await enqueue({ type: "rejection.changed", leadId }, AFTER_UPDATE);
  }

  await continueWork(leadId, status, leftAt);

  const moved = await repositories.lead.updateIfOutcomeUnchanged(lead, {
    status,
    rejectionCode: null,
    rejectionReason: null,
    ...(step === "ready" && { sentChannel: null, sentText: null }),
  });

  if (moved && status !== "new" && !isRecorded(events, status)) {
    await repositories.leadEvent.append({ organizationId, leadId, type: status });
  }

  return moved;
}

async function moveTo(lead: LeadWithContext, step: Step): Promise<boolean> {
  const { id: leadId, organizationId, status } = lead;
  const steps = await stepsUpTo(lead, step);
  const isReached =
    status === "rejected"
      ? isRecorded(steps.events, step)
      : STEPS.indexOf(status) >= STEPS.indexOf(step);

  if (step === "ready" || isReached) {
    return moveBack(lead, step, steps);
  }

  const recorded = await recordOutcome(organizationId, { leadId, outcome: step });
  return recorded.status === step;
}

export async function setLeadStatus(
  organizationId: string,
  leadId: string,
  status: SettableLeadStatus,
): Promise<boolean> {
  for (let attempt = 0; attempt < UPDATE_TRIES; attempt += 1) {
    const lead = await repositories.lead.findByIdAndOrganizationId(leadId, organizationId);

    if (lead === null || !SettableLeadStatusSchema.safeParse(lead.status).success) {
      return false;
    }

    if (status === "rejected") {
      await recordOutcome(organizationId, { leadId, outcome: status });
      return true;
    }

    if (lead.status === status || (await moveTo(lead, status))) {
      return true;
    }
  }

  throw new Error(`Lead ${leadId} kept changing`);
}
