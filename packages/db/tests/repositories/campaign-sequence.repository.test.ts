import { beforeEach, describe, expect, it } from "vitest";
import { CampaignSequenceRepository } from "../../src/repositories/campaign-sequence.repository.js";
import {
  SequenceChangeRepository,
  type SequenceChangeCreate,
} from "../../src/repositories/sequence-change.repository.js";
import { seedMember, seedOrganization, seedProduct, seedUser } from "../helpers/d1-fixtures.js";
import { readPlans } from "../helpers/query-plan.js";
import {
  minutesFromNow,
  NOW,
  seedAccount,
  seedAtStep,
  seedRunning,
} from "../helpers/running-sequence.js";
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

describe("CampaignSequenceRepository on D1", () => {
  beforeEach(async () => {
    await seedUser(d1.client, "u_1", { name: "Mara" });
    await seedOrganization(d1.client, "t_1");
    await seedProduct(d1.client, "p_1", "t_1", { status: "ready" });
  });

  it("creates one draft for a campaign, whoever comes first", async () => {
    const changeId = await writeChange({ steps: [EMAIL_WITH_MESSAGE, VISIT] });
    const second = await writeChange();
    await expect(sequences().findByCampaignId("p_1")).resolves.toBeNull();

    await expect(sequences().create({ campaignId: "p_1", changeId })).resolves.toBe(true);
    await expect(sequences().create({ campaignId: "p_1", changeId: second })).resolves.toBe(false);

    await expect(sequences().findByCampaignId("p_1")).resolves.toEqual({
      changeId,
      editingSince: null,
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

    const move = { campaignId: "p_1", changeId: next, displaced: [VISIT.id], version: 1 };
    await expect(sequences().moveTo({ ...move, version: 2 })).resolves.toBe(false);
    await expect(sequences().moveTo(move)).resolves.toBe(true);
    await expect(sequences().moveTo(move)).resolves.toBe(false);

    await expect(sequences().findByCampaignId("p_1")).resolves.toMatchObject({
      changeId: next,
      nextId: null,
      previousId: first,
      steps: [],
      template: "blank",
      version: 2,
    });
  });

  it("leaves a started sequence where it is until somebody edits it, and names who sends", async () => {
    const changeId = await writeChange();
    await sequences().create({ campaignId: "p_1", changeId });
    await d1.client.campaignSequence.updateMany({ data: { senderId: "u_1", status: "running" } });
    const next = await writeChange({ previousId: changeId });
    const move = { campaignId: "p_1", changeId: next, displaced: [], version: 1 };

    await expect(sequences().moveTo(move)).resolves.toBe(false);
    await expect(sequences().findByCampaignId("p_1")).resolves.toMatchObject({
      changeId,
      sender: { id: "u_1", name: "Mara" },
      status: "running",
    });

    await sequences().startEditing("p_1", NOW);
    await expect(sequences().moveTo(move)).resolves.toBe(true);
  });

  it("holds an edit from the first press until it is done with the steps that were seen", async () => {
    const changeId = await writeChange();
    await sequences().create({ campaignId: "p_1", changeId });
    const editingSince = async () =>
      (await d1.client.campaignSequence.findFirstOrThrow()).editingSince;
    const seen = { campaignId: "p_1", changeId, editingSince: NOW, version: 1 };
    await sequences().startEditing("p_1", NOW);
    await expect(editingSince()).resolves.toBeNull();

    await d1.client.campaignSequence.updateMany({ data: { status: "paused" } });
    await sequences().startEditing("p_1", NOW);
    await sequences().startEditing("p_1", minutesFromNow(5));
    await expect(editingSince()).resolves.toEqual(NOW);
    await expect(sequences().findByCampaignId("p_1")).resolves.toMatchObject({
      editingSince: NOW,
      isEditing: true,
    });
    await expect(sequences().finishEditing({ ...seen, version: 2 })).resolves.toBe(false);
    await expect(sequences().finishEditing({ ...seen, changeId: "other" })).resolves.toBe(false);
    await expect(editingSince()).resolves.toEqual(NOW);

    await expect(sequences().finishEditing(seen)).resolves.toBe(true);
    await expect(editingSince()).resolves.toBeNull();

    await sequences().startEditing("p_1", minutesFromNow(5));
    await expect(sequences().finishEditing(seen)).resolves.toBe(false);
    await expect(editingSince()).resolves.toEqual(minutesFromNow(5));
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

    await d1.client.campaignSequence.update({
      where: { campaignId: "p_3" },
      data: { editingSince: NOW, status: "paused" },
    });
    const outlines = await sequences().listOutlinesOfOrganization("t_1");

    expect(
      outlines
        .map((outline) => ({ ...outline, stepTypes: outline.stepTypes.toSorted() }))
        .toSorted((one, other) => one.campaignId.localeCompare(other.campaignId)),
    ).toEqual([
      {
        campaignId: "p_1",
        isEditing: false,
        senderId: null,
        status: "draft",
        stepTypes: ["email", "message", "visit"],
      },
      { campaignId: "p_3", isEditing: true, senderId: null, status: "paused", stepTypes: [] },
      { campaignId: "p_4", isEditing: false, senderId: null, status: null, stepTypes: [] },
    ]);
  });

  it("knows whether the organization has one, without a look at all the others", async () => {
    await seedOrganization(d1.client, "t_2");
    await seedProduct(d1.client, "p_2", "t_2", { status: "ready" });
    await sequences().create({ campaignId: "p_1", changeId: await writeChange() });

    await expect(sequences().existsInOrganization("t_1")).resolves.toBe(true);
    await expect(sequences().existsInOrganization("t_2")).resolves.toBe(false);

    const [plan = []] = await readPlans(d1, async () => sequences().existsInOrganization("t_1"));
    expect(plan.filter((step) => step.startsWith("SCAN"))).toEqual([]);
  });

  it("starts a draft once, from the version that was seen", async () => {
    const changeId = await writeChange();
    await sequences().create({ campaignId: "p_1", changeId });
    const started = { senderId: "u_1", startedAt: NOW, timeZone: "Europe/Berlin" };
    const start = async (version: number) =>
      sequences().start({ ...started, campaignId: "p_1", version });

    await expect(sequences().pause("p_1")).resolves.toBe(false);
    await expect(
      sequences().resume({ campaignId: "p_1", senderId: started.senderId }),
    ).resolves.toBe(false);
    await expect(start(2)).resolves.toBe(false);
    const starts = await Promise.all([start(1), start(1)]);
    expect(starts.toSorted()).toEqual([false, true]);
    await expect(d1.client.campaignSequence.findFirst()).resolves.toMatchObject({
      ...started,
      status: "running",
      version: 1,
    });

    await expect(sequences().pause("p_1")).resolves.toBe(true);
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
    await sequences().moveTo({ campaignId: "p_1", changeId: next, displaced: [], version: 1 });

    await d1.client.campaign.deleteMany({ where: { id: "p_1" } });

    await expect(sequences().findByCampaignId("p_1")).resolves.toBeNull();
    await expect(d1.client.sequenceChange.count()).resolves.toBe(0);
  });
});

describe("a started sequence on D1", () => {
  it("never moves a step that a lead came to, not even one who has no row for it yet", async () => {
    const { changeId } = await seedRunning(d1.client, "1", { editingSince: NOW });
    const ids = [VISIT.id, EMAIL_WITH_MESSAGE.id, "nobody"];
    const move = { campaignId: "p_1", changeId, version: 1 };
    const moveOut = async (id: string) => sequences().moveTo({ ...move, displaced: [id] });
    await expect(sequences().listPassed("p_1", ids)).resolves.toEqual([]);

    await seedAtStep(d1.client, "l_1");
    await expect(moveOut(VISIT.id)).resolves.toBe(false);
    await d1.client.sequenceLead.update({
      where: { leadId: "l_1" },
      data: { stepId: EMAIL_WITH_MESSAGE.id },
    });
    await expect(moveOut(EMAIL_WITH_MESSAGE.id)).resolves.toBe(false);
    await expect(moveOut(VISIT.id)).resolves.toBe(false);

    await expect(sequences().listPassed("p_1", ids)).resolves.toEqual(ids.slice(0, 2));
    await expect(sequences().listPassed("p_2", ids)).resolves.toEqual([]);
    await expect(moveOut("nobody")).resolves.toBe(true);
  });

  it("goes on for its own sender, and from the accounts of whoever starts it again", async () => {
    await seedRunning(d1.client, "1", { status: "paused" });
    await seedUser(d1.client, "u_2");
    const started = { senderId: "u_2", startedAt: NOW, timeZone: "Asia/Tokyo" };
    const start = async () => sequences().start({ ...started, campaignId: "p_1", version: 1 });
    const resume = async (senderId: string) => sequences().resume({ campaignId: "p_1", senderId });

    await expect(resume("u_2")).resolves.toBe(false);
    await expect(resume("u_1")).resolves.toBe(true);
    await expect(start()).resolves.toBe(false);

    await sequences().pause("p_1");
    await sequences().startEditing("p_1", NOW);
    await expect(start()).resolves.toBe(false);
    await d1.client.campaignSequence.updateMany({ data: { editingSince: null } });
    await expect(start()).resolves.toBe(true);
    await expect(d1.client.campaignSequence.findFirst()).resolves.toMatchObject({
      senderId: "u_2",
      status: "running",
      timeZone: "Asia/Tokyo",
    });
  });

  describe("whose sender is gone", () => {
    const TYPES = { email: ["email"], linkedin: ["visit", "message"] } as const;
    const EMAIL = { kind: "email" } as const;

    async function statusNow(): Promise<string> {
      await sequences().pauseAbandoned(TYPES);
      const where = { campaignId: "p_1" };
      return (await d1.client.campaignSequence.findUniqueOrThrow({ where })).status;
    }

    beforeEach(async () => {
      await seedRunning(d1.client, "1");
      await seedUser(d1.client, "u_ben");
      await seedMember(d1.client, "o_1", "u_ben");
      await seedAccount(d1.client, "a_mail", { organizationId: "o_1", userId: "u_1" }, EMAIL);
    });

    it("runs on while the sender has each account, also one that is signed out", async () => {
      await d1.client.sendingAccount.updateMany({ data: { status: "disconnected" } });
      await expect(statusNow()).resolves.toBe("running");
    });

    it("needs no account that none of its steps uses", async () => {
      await d1.client.sequenceChange.updateMany({ data: { steps: [VISIT] } });
      await d1.client.sendingAccount.deleteMany({ where: { kind: "email" } });
      await expect(statusNow()).resolves.toBe("running");
    });

    it.each<[string, () => Promise<unknown>]>([
      [
        "disconnected an account",
        async () =>
          d1.client.sendingAccount.update({ where: { id: "a_mail" }, data: { connectedAt: null } }),
      ],
      [
        "left the organization",
        async () => d1.client.organizationMember.deleteMany({ where: { userId: "u_1" } }),
      ],
      ["was deleted", async () => d1.client.user.delete({ where: { id: "u_1" } })],
      [
        "lost the organization",
        async () =>
          d1.client.organization.update({ where: { id: "o_1" }, data: { deletedAt: NOW } }),
      ],
    ])("is paused once they %s, unless somebody edits it", async (_what, leave) => {
      await sequences().startEditing("p_1", NOW);
      await leave();
      await expect(statusNow()).resolves.toBe("running");

      await d1.client.campaignSequence.updateMany({ data: { editingSince: null } });
      await expect(statusNow()).resolves.toBe("paused");
    });

    it("isn't helped by the account of a colleague, or by one in another organization", async () => {
      await seedRunning(d1.client, "2");
      await seedAccount(d1.client, "b_mail", { organizationId: "o_2", userId: "u_2" }, EMAIL);
      await seedMember(d1.client, "o_1", "u_2");
      await seedAccount(d1.client, "a_ben", { organizationId: "o_1", userId: "u_2" }, EMAIL);
      await seedAccount(d1.client, "a_other", { organizationId: "o_2", userId: "u_1" }, EMAIL);
      await expect(statusNow()).resolves.toBe("running");

      await d1.client.sendingAccount.delete({ where: { id: "a_mail" } });
      await expect(statusNow()).resolves.toBe("paused");
      await expect(
        d1.client.campaignSequence.findUnique({ where: { campaignId: "p_2" } }),
      ).resolves.toMatchObject({ status: "running" });
    });

    it("needs the account of a step on a side path, too", async () => {
      await d1.client.sequenceChange.updateMany({ data: { steps: [EMAIL_WITH_MESSAGE] } });
      await d1.client.sendingAccount.delete({ where: { id: "a_1" } });
      await expect(statusNow()).resolves.toBe("paused");
    });

    it("stays a draft when it is one", async () => {
      await d1.client.campaignSequence.updateMany({ data: { senderId: null, status: "draft" } });
      await expect(statusNow()).resolves.toBe("draft");
    });
  });
});
