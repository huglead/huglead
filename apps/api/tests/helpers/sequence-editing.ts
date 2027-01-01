import type { SequenceDto, SequenceStep } from "@huglead/shared/dtos";
import { sequenceService } from "../../src/services/index.js";
import type { SequenceWorld } from "./sequence-world.js";

type EditedWorld = Pick<SequenceWorld, "campaign">;

export async function sequenceNow({ campaign }: EditedWorld): Promise<SequenceDto> {
  const sequence = await sequenceService.read(campaign.organizationId, campaign.campaignId);

  if (sequence === null) {
    throw new Error("There is no sequence");
  }

  return sequence;
}

export async function startEdit({ campaign }: EditedWorld): Promise<SequenceDto> {
  return sequenceService.edit(campaign);
}

export async function changeSteps(
  world: EditedWorld,
  steps: readonly SequenceStep[],
): Promise<SequenceDto> {
  const { version } = await sequenceNow(world);
  return sequenceService.change({ ...world.campaign, steps: [...steps], version });
}

export async function endEdit(world: EditedWorld): Promise<SequenceDto> {
  const { version } = await sequenceNow(world);
  return sequenceService.done({ ...world.campaign, version });
}

/** Edit, a change of the steps, and Done. */
export async function editTo(
  world: EditedWorld,
  steps: readonly SequenceStep[],
): Promise<SequenceDto> {
  await startEdit(world);
  await changeSteps(world, steps);

  return endEdit(world);
}
