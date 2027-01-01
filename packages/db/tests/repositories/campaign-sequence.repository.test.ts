import { beforeEach, describe, expect, it } from "vitest";
import { CampaignSequenceRepository } from "../../src/repositories/campaign-sequence.repository.js";
import {
  SequenceChangeRepository,
  type SequenceChangeCreate,
} from "../../src/repositories/sequence-change.repository.js";
import { seedOrganization, seedProduct, seedUser } from "../helpers/d1-fixtures.js";
import { NOW, seedRunning } from "../helpers/running-sequence.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";
import { EMAIL_WITH_MESSAGE, VISIT } from "../helpers/sequence-fixtures.js";

const d1 = useScratchPrisma();

function sequences(): CampaignSequenceRepository {
  return new CampaignSequenceRepository(d1.client);
}

async function writeChange(change: Partial<SequenceChangeCreate> = {}): Promise<string> {
  return new SequenceChangeRepository(d1.client).create({
    campaignId: "p_1",
    createdById: "u_1",
    previousId: null,
    steps: [VISIT],
    template: "warm",
    ...change,
  });
}

beforeEach(async () => {
  await seedUser(d1.client, "u_1", { name: "Mara" });
  await seedOrganization(d1.client, "t_1");
  await seedProduct(d1.client, "p_1", "t_1", { status: "ready" });
});

describe("CampaignSequenceRepository on D1", () => {
  it("creates one draft for a campaign, whoever comes first", async () => {
    const changeId = await writeChange({ steps: [EMAIL_WITH_MESSAGE, VISIT] });
    const second = await writeChange();
    await expect(sequences().findByCampaignId("p_1")).resolves.toBeNull();

    await expect(sequences().create({ campaignId: "p_1", changeId })).resolves.toBe(true);
    await expect(sequences().create({ campaignId: "p_1", changeId: second })).resolves.toBe(false);

    await expect(sequences().findByCampaignId("p_1")).resolves.toEqual({
      changeId,
      isEditing: false,
      nextId: null,
      previousId: null,
      sender: null,
      status: "draft",
      steps: [EMAIL_WITH_MESSAGE, VISIT],
      template: "warm",
      version: 1,
    });
  });

  it("moves a draft only from the version that was seen", async () => {
    const first = await writeChange();
    await sequences().create({ campaignId: "p_1", changeId: first });
    const next = await writeChange({ previousId: first, steps: [], template: "blank" });
    await expect(sequences().findByCampaignId("p_1")).resolves.toMatchObject({ nextId: next });

    const move = { campaignId: "p_1", changeId: next, version: 1 };
    await expect(sequences().moveDraft({ ...move, version: 2 })).resolves.toBe(false);
    await expect(sequences().moveDraft(move)).resolves.toBe(true);
    await expect(sequences().moveDraft(move)).resolves.toBe(false);

    await expect(sequences().findByCampaignId("p_1")).resolves.toMatchObject({
      changeId: next,
      nextId: null,
      previousId: first,
      steps: [],
      template: "blank",
      version: 2,
    });
  });

  it("leaves a started sequence where it is, and names who sends", async () => {
    const changeId = await writeChange();
    await sequences().create({ campaignId: "p_1", changeId });
    await d1.client.campaignSequence.updateMany({ data: { senderId: "u_1", status: "running" } });
    const next = await writeChange({ previousId: changeId });

    await expect(
      sequences().moveDraft({ campaignId: "p_1", changeId: next, version: 1 }),
    ).resolves.toBe(false);
    await expect(sequences().findByCampaignId("p_1")).resolves.toMatchObject({
      changeId,
      sender: { id: "u_1", name: "Mara" },
      status: "running",
    });
  });

  it("lists which steps each campaign of the organization has", async () => {
    await seedOrganization(d1.client, "t_2");
    await seedProduct(d1.client, "p_2", "t_2", { status: "ready" });
    await d1.client.campaign.createMany({
      data: ["p_3", "p_4"].map((id) => ({
        id,
        name: id,
        organizationId: "t_1",
        productId: "p_1",
      })),
    });
    const changes: [string, SequenceChangeCreate["steps"]][] = [
      ["p_1", [EMAIL_WITH_MESSAGE, VISIT]],
      ["p_2", [VISIT]],
      ["p_3", []],
    ];

    for (const [campaignId, steps] of changes) {
      const changeId = await writeChange({ campaignId, steps });
      await sequences().create({ campaignId, changeId });
    }

    const outlines = await sequences().listOutlinesOfOrganization("t_1");

    expect(
      outlines
        .map((outline) => ({ ...outline, stepTypes: outline.stepTypes.toSorted() }))
        .toSorted((one, other) => one.campaignId.localeCompare(other.campaignId)),
    ).toEqual([
      {
        campaignId: "p_1",
        senderId: null,
        status: "draft",
        stepTypes: ["email", "message", "visit"],
      },
      { campaignId: "p_3", senderId: null, status: "draft", stepTypes: [] },
      { campaignId: "p_4", senderId: null, status: null, stepTypes: [] },
    ]);
  });

  it("starts a draft once, from the version that was seen", async () => {
    const changeId = await writeChange();
    await sequences().create({ campaignId: "p_1", changeId });
    const started = { senderId: "u_1", startedAt: NOW, timeZone: "Europe/Berlin" };
    const start = async (version: number) =>
      sequences().start({ ...started, campaignId: "p_1", version });

    await expect(sequences().setStatus("p_1", "running")).resolves.toBe(false);
    await expect(start(2)).resolves.toBe(false);
    const starts = await Promise.all([start(1), start(1)]);
    expect(starts.toSorted()).toEqual([false, true]);
    await expect(d1.client.campaignSequence.findFirst()).resolves.toMatchObject({
      ...started,
      status: "running",
      version: 1,
    });

    await expect(sequences().setStatus("p_1", "paused")).resolves.toBe(true);
    await expect(sequences().findRunning("p_1")).resolves.toBeNull();
  });

  it("lists the running ones of organizations that pay, page by page", async () => {
    const { changeId } = await seedRunning(d1.client, "2");
    await seedRunning(d1.client, "3");
    await seedRunning(d1.client, "4", { editingSince: NOW });
    await expect(sequences().findByCampaignId("p_4")).resolves.toMatchObject({ isEditing: true });
    await seedRunning(d1.client, "5", { status: "paused" });
    await seedRunning(d1.client, "6", { senderId: null });
    await seedRunning(d1.client, "7");
    await d1.client.organization.update({ where: { id: "o_7" }, data: { deletedAt: NOW } });
    const second = {
      campaignId: "p_2",
      changeId,
      organizationId: "o_2",
      senderId: "u_2",
      steps: [VISIT, EMAIL_WITH_MESSAGE],
    };

    await expect(sequences().listRunning({ after: "", limit: 1 })).resolves.toEqual([second]);
    const others = await sequences().listRunning({ after: "p_2", limit: 10 });
    expect(others.map(({ campaignId }) => campaignId)).toEqual(["p_3"]);
    await expect(sequences().findRunning("p_2")).resolves.toEqual(second);
    await expect(sequences().findRunning("p_6")).resolves.toBeNull();
  });

  it("goes with its campaign, together with every change", async () => {
    const first = await writeChange();
    await sequences().create({ campaignId: "p_1", changeId: first });
    const next = await writeChange({ previousId: first });
    await sequences().moveDraft({ campaignId: "p_1", changeId: next, version: 1 });

    await d1.client.campaign.deleteMany({ where: { id: "p_1" } });

    await expect(sequences().findByCampaignId("p_1")).resolves.toBeNull();
    await expect(d1.client.sequenceChange.count()).resolves.toBe(0);
  });
});
