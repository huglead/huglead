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

  it("keeps what can be undone and redone, and drops the rest", async () => {
    const changes = new SequenceChangeRepository(d1.client);
    const sequences = new CampaignSequenceRepository(d1.client);
    const write = (previousId: string | null) =>
      changes.create({ ...CHANGE, previousId, steps: [] });
    const first = await write(null);
    await sequences.create({ campaignId: "p_1", changeId: first });
    const second = await write(first);
    const undone = await write(second);
    const undoneBefore = await write(undone);
    const third = await write(second);
    await sequences.moveTo({ campaignId: "p_1", changeId: third, displaced: [], version: 1 });
    const kept = async () =>
      (await d1.client.sequenceChange.findMany({ select: { id: true } })).map(({ id }) => id);

    const fourth = await write(third);
    await changes.deleteUnreachable({ campaignId: "p_1", undoLimit: 2 });
    expect((await kept()).toSorted()).toEqual([first, second, third, fourth].toSorted());
    expect(await kept()).not.toContain(undoneBefore);

    await changes.deleteUnreachable({ campaignId: "p_1", undoLimit: 1 });
    expect((await kept()).toSorted()).toEqual([second, third, fourth].toSorted());
    await sequences.moveTo({ campaignId: "p_1", changeId: second, displaced: [], version: 2 });
    await expect(sequences.findByCampaignId("p_1")).resolves.toMatchObject({
      nextId: third,
      previousId: null,
    });
  });

  it("leaves the changes of other campaigns", async () => {
    await seedOrganization(d1.client, "t_2");
    await seedProduct(d1.client, "p_2", "t_2", { status: "ready" });
    const changes = new SequenceChangeRepository(d1.client);
    const held = await changes.create({ ...CHANGE, steps: [VISIT] });
    const other = await changes.create({ ...CHANGE, campaignId: "p_2", steps: [VISIT] });
    await new CampaignSequenceRepository(d1.client).create({ campaignId: "p_1", changeId: held });

    await changes.deleteUnreachable({ campaignId: "p_1", undoLimit: 0 });

    await expect(d1.client.sequenceChange.count({ where: { id: other } })).resolves.toBe(1);
  });

  it("reads the steps of a change, and none of one that is gone", async () => {
    const changes = new SequenceChangeRepository(d1.client);
    const id = await changes.create({ ...CHANGE, steps: [VISIT] });

    await expect(changes.findSteps(id)).resolves.toEqual([VISIT]);
    await changes.deleteUnused(id);
    await expect(changes.findSteps(id)).resolves.toBeNull();
  });

  it("refuses to read steps that are none", () => {
    expect(() => decodeSteps([{ ...VISIT, type: "call" }])).toThrow("sequence_change.steps");
  });
});
