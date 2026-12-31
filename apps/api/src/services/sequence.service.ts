import { type CampaignSequence, repositories, type SequenceChangeCreate } from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import type { SequenceDto, SequenceSummaryDto } from "@huglead/shared/dtos";
import { channelsOfTypes, templateSteps } from "@huglead/shared/sequence";
import type { PickSequenceBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { findOwnCampaign } from "./campaign.service.js";

interface SequencePick extends PickSequenceBody {
  campaignId: string;
  organizationId: string;
  userId: string;
}

const NOBODY_YET = { accepted: 0, contacted: 0, invited: 0, leads: 0, replied: 0 };

function toSequenceDto(sequence: CampaignSequence): SequenceDto {
  const { canRedo, canUndo, sender, status, steps, version } = sequence;
  return { canRedo, canUndo, sender, status, steps, version };
}

function conflict(message: string): HTTPException {
  return new HTTPException(httpStatus.CONFLICT, { message });
}

function assertDraft({ status }: CampaignSequence): void {
  if (status !== "draft") {
    throw conflict(errors.SEQUENCE_STARTED);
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
    const sequence = await repositories.campaignSequence.findByCampaignId(campaignId);

    return sequence === null ? null : toSequenceDto(sequence);
  }

  public async pick({
    campaignId,
    organizationId,
    template,
    userId,
    version,
  }: SequencePick): Promise<SequenceDto> {
    await findOwnCampaign(organizationId, campaignId);
    const current = await repositories.campaignSequence.findByCampaignId(campaignId);

    if (current !== null) {
      assertDraft(current);
    }

    if (current?.template === template) {
      return toSequenceDto(current);
    }

    return this.save(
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

  private async save(change: SequenceChangeCreate, version: number): Promise<SequenceDto> {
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

    return {
      canRedo: false,
      canUndo: change.previousId !== null,
      sender: null,
      status: "draft",
      steps: change.steps,
      version: version + 1,
    };
  }
}
