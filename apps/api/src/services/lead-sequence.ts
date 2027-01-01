import { repositories } from "@huglead/db";
import type { LeadDetailsDto, LeadSequenceDto } from "@huglead/shared/dtos";
import { channelsOf, holdOf } from "@huglead/shared/sequence";
import { isSequenceOn } from "../lib/feature-flags.js";
import { heldChannelsOf } from "./held-channels.js";
import { turnOf } from "./lead-turn.js";
import type { LeadViewer } from "./requested-lead.js";

type HeldTurn = NonNullable<LeadSequenceDto["turn"]>;

export async function isOnSequenceStep(leadId: string): Promise<boolean> {
  return (await repositories.lead.listInSequence([leadId])).length > 0;
}

export async function isWrittenBySequence({
  leadId,
  userId,
}: Pick<LeadViewer, "leadId" | "userId">): Promise<boolean> {
  return (await isOnSequenceStep(leadId)) && (await isSequenceOn(userId));
}

export async function areSequencesShown({
  organizationId,
  userId,
}: Pick<LeadViewer, "organizationId" | "userId">): Promise<boolean> {
  return (
    (await repositories.campaignSequence.existsInOrganization(organizationId)) &&
    (await isSequenceOn(userId))
  );
}

async function heldTurnOf(
  { leadId, organizationId }: LeadViewer,
  { campaignId, stepId }: { campaignId: string; stepId: string | null },
): Promise<HeldTurn | null> {
  const [steps, sequence, accounts] = await Promise.all([
    repositories.leadStep.listByLead(leadId),
    repositories.campaignSequence.findByCampaignId(campaignId),
    repositories.sendingAccount.listConnected({ organizationId }),
  ]);
  const step = steps.find((one) => one.stepId === stepId);
  const turn = step === undefined ? null : turnOf(step);

  if (turn === null || sequence === null) {
    return null;
  }

  const { isEditing, sender, status } = sequence;
  const held = heldChannelsOf(channelsOf(sequence.steps), sender?.id ?? null, accounts);

  return { ...turn, heldBy: holdOf(turn, { ...held, isEditing, status }, Date.now()) };
}

export async function sequenceFieldOf(
  viewer: LeadViewer,
): Promise<Pick<LeadDetailsDto, "sequence">> {
  const place = await repositories.sequenceLead.findByLead(viewer);

  if (place === null) {
    return { sequence: null };
  }

  if (!(await isSequenceOn(viewer.userId))) {
    return {};
  }

  const isRunning = await isOnSequenceStep(viewer.leadId);
  const turn = isRunning ? await heldTurnOf(viewer, place) : null;

  return { sequence: { campaignId: place.campaignId, isRunning, turn } };
}
