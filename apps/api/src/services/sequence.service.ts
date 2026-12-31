import { type CampaignSequence, repositories, type SequenceChangeCreate } from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import type { SequenceDto, SequenceLeadsDto, SequenceSummaryDto } from "@huglead/shared/dtos";
import { channelsOfTypes, templateSteps } from "@huglead/shared/sequence";
import type {
  ChangeSequenceBody,
  PickSequenceBody,
  SequenceVersionBody,
} from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { runInBackground } from "../lib/background.js";
import { findOwnCampaign } from "./campaign.service.js";
import { sequenceLeadsOf } from "./sequence-leads.js";

interface SequenceOwner {
  campaignId: string;
  organizationId: string;
}

interface SequenceAuthor extends SequenceOwner {
  userId: string;
}

type SequencePick = PickSequenceBody & SequenceAuthor;
type SequenceEdit = ChangeSequenceBody & SequenceAuthor;
export type SequenceStepBack = SequenceOwner & SequenceVersionBody;

const NOBODY_YET = { accepted: 0, contacted: 0, invited: 0, leads: 0, replied: 0 };
const UNDO_LIMIT = 100;

function toSequenceDto(sequence: CampaignSequence, leads: SequenceLeadsDto): SequenceDto {
  const { nextId, previousId, sender, status, steps, version } = sequence;

  return {
    canRedo: nextId !== null,
    canUndo: previousId !== null,
    leads,
    sender,
    status,
    steps,
    version,
  };
}

function conflict(message: string): HTTPException {
  return new HTTPException(httpStatus.CONFLICT, { message });
}

function notFound(): HTTPException {
  return new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
}

async function findDraft({
  campaignId,
  organizationId,
}: SequenceOwner): Promise<CampaignSequence | null> {
  await findOwnCampaign(organizationId, campaignId);
  const sequence = await repositories.campaignSequence.findByCampaignId(campaignId);

  if (sequence !== null && sequence.status !== "draft") {
    throw conflict(errors.SEQUENCE_STARTED);
  }

  return sequence;
}

async function requireDraft(step: SequenceStepBack): Promise<CampaignSequence> {
  const draft = await findDraft(step);

  if (draft === null) {
    throw notFound();
  }

  if (draft.version !== step.version) {
    throw conflict(errors.SEQUENCE_CHANGED);
  }

  return draft;
}

async function describeSequence({
  campaignId,
  organizationId,
}: SequenceOwner): Promise<SequenceDto | null> {
  const [sequence, leads] = await Promise.all([
    repositories.campaignSequence.findByCampaignId(campaignId),
    sequenceLeadsOf(organizationId, campaignId),
  ]);

  return sequence === null ? null : toSequenceDto(sequence, leads);
}

async function describeSaved(owner: SequenceOwner): Promise<SequenceDto> {
  const sequence = await describeSequence(owner);

  if (sequence === null) {
    throw notFound();
  }

  return sequence;
}

async function saveChange(change: SequenceChangeCreate, version: number): Promise<void> {
  const { campaignSequence, sequenceChange } = repositories;
  const { campaignId } = change;
  const changeId = await sequenceChange.create(change);
  const isSaved = await (version === 0
    ? campaignSequence.create({ campaignId, changeId })
    : campaignSequence.moveDraft({ campaignId, changeId, version }));

  if (!isSaved) {
    await sequenceChange.deleteUnused(changeId);
    throw conflict(errors.SEQUENCE_CHANGED);
  }
}

export class SequenceService {
  public async listOfOrganization(organizationId: string): Promise<SequenceSummaryDto[]> {
    const outlines = await repositories.campaignSequence.listOutlinesOfOrganization(organizationId);

    return outlines.map(({ campaignId, status, stepTypes }) => ({
      campaignId,
      channels: channelsOfTypes(stepTypes),
      numbers: NOBODY_YET,
      status,
    }));
  }

  public async read(organizationId: string, campaignId: string): Promise<SequenceDto | null> {
    await findOwnCampaign(organizationId, campaignId);
    return describeSequence({ campaignId, organizationId });
  }

  public async pick(pick: SequencePick): Promise<SequenceDto> {
    const { campaignId, template, userId, version } = pick;
    const current = await findDraft(pick);

    if (current?.template !== template) {
      await saveChange(
        {
          campaignId,
          createdById: userId,
          previousId: current?.changeId ?? null,
          steps: templateSteps(template),
          template,
        },
        version,
      );
    }

    return describeSaved(pick);
  }

  public async change(edit: SequenceEdit): Promise<SequenceDto> {
    const { campaignId, steps, userId, version } = edit;
    const { changeId, template } = await requireDraft(edit);
    await saveChange(
      { campaignId, createdById: userId, previousId: changeId, steps, template },
      version,
    );
    runInBackground(
      repositories.sequenceChange.deleteUnreachable({ campaignId, undoLimit: UNDO_LIMIT }),
      { campaignId, phase: "sequence_history" },
    );

    return describeSaved(edit);
  }

  public async undo(step: SequenceStepBack): Promise<SequenceDto> {
    const { previousId } = await requireDraft(step);
    return this.travel(step, previousId);
  }

  public async redo(step: SequenceStepBack): Promise<SequenceDto> {
    const { nextId } = await requireDraft(step);
    return this.travel(step, nextId);
  }

  private async travel(step: SequenceStepBack, changeId: string | null): Promise<SequenceDto> {
    const { campaignId, version } = step;

    if (
      changeId !== null &&
      !(await repositories.campaignSequence.moveDraft({ campaignId, changeId, version }))
    ) {
      throw conflict(errors.SEQUENCE_CHANGED);
    }

    return describeSaved(step);
  }
}
