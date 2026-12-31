import { beforeEach, describe, expect, it } from "vitest";
import { CampaignSequenceRepository } from "../../src/repositories/campaign-sequence.repository.js";
import {
  decodeSteps,
  SequenceChangeRepository,
} from "../../src/repositories/sequence-change.repository.js";
import { seedOrganization, seedProduct } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";
import { VISIT } from "../helpers/sequence-fixtures.js";

const d1 = useScratchPrisma();

const CHANGE = {
  campaignId: "p_1",
  createdById: null,
  previousId: null,
  steps: [VISIT],
  template: "warm",
} as const;

beforeEach(async () => {
  await seedOrganization(d1.client, "t_1");
  await seedProduct(d1.client, "p_1", "t_1", { status: "ready" });
});

describe("SequenceChangeRepository on D1", () => {
  it("deletes a change that lost, never the one that holds the steps", async () => {
    const changes = new SequenceChangeRepository(d1.client);
    const held = await changes.create({ ...CHANGE, steps: [VISIT] });
    const lost = await changes.create({ ...CHANGE, steps: [] });
    await new CampaignSequenceRepository(d1.client).create({ campaignId: "p_1", changeId: held });

    await changes.deleteUnused(lost);
    await changes.deleteUnused(held);

    await expect(d1.client.sequenceChange.findMany({ select: { id: true } })).resolves.toEqual([
      { id: held },
    ]);
  });

  it("refuses to read steps that are none", () => {
    expect(() => decodeSteps([{ ...VISIT, type: "call" }])).toThrow("sequence_change.steps");
  });
});
