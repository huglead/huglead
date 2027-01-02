import { prisma, type SendingAccountKind, type SequenceStepType } from "@huglead/db";
import { errors, limits, time } from "@huglead/shared/constants";
import type { SequenceDto, SequenceStep } from "@huglead/shared/dtos";
import { updateStep } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lookAtAccount } from "../../src/engine/sending/look-at-account.js";
import { finishRemovedAccounts } from "../../src/engine/sending/removed-accounts.js";
import { runSequences } from "../../src/engine/sequences/run-sequences.js";
import {
  leadService,
  organizationRosterService,
  organizationService,
  sendingService,
  sequenceService,
  unipileWebhookService,
} from "../../src/services/index.js";
import type { ArrivedEmail } from "../helpers/fake-mailboxes.js";
import type { UnipileEvent } from "../helpers/fake-unipile.js";
import { leadState } from "../helpers/lead-email.js";
import { endPlan, seedPaidOrganization } from "../helpers/organization-roster.js";
import { connectAccount } from "../helpers/send-world.js";
import { changeSteps, endEdit, sequenceNow, startEdit } from "../helpers/sequence-editing.js";
import {
  expectPrivate,
  heardFrom,
  letInForLater,
  passDays,
  reconnect,
  SECRET,
  viewerOf,
  withDayToAnswer,
} from "../helpers/sequence-incoming.js";
import { addStep, idAt, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  deliverEvent,
  emailsTo,
  lastEmailTo,
  openTextWorld,
  replyByEmail,
  replyInChat,
  runSteps,
  type TextLead,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import {
  acceptInvitation,
  actsOf,
  actsOn,
  bringLead,
  closeSequenceWorld,
  placeOf,
  setAccountStatus,
  stepOf,
  switchSequence,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

let world: TextWorld;

async function senderAccount(kind: SendingAccountKind = "linkedin") {
  const { campaign, organization } = world;
  const { organizationId } = organization;
  return prisma.sendingAccount.findFirstOrThrow({
    where: { connectedAt: { not: null }, kind, organizationId, userId: campaign.userId },
  });
}

async function disconnect(kind?: SendingAccountKind): Promise<void> {
  const { organizationId, userId } = world.campaign;
  const { id: connectionId } = await senderAccount(kind);
  await sendingService.disconnect({ connectionId, organizationId, userId });
}

async function statusNow(): Promise<string> {
  const { status } = await prisma.campaignSequence.findUniqueOrThrow({
    where: { campaignId: world.campaign.campaignId },
  });
  return status;
}

interface NewSender {
  accountId: string;
  mailboxId: string;
  start: () => Promise<SequenceDto>;
}

async function bringNewSender(): Promise<NewSender> {
  const { organization, unipile } = world;
  const { owner: member } = organization;
  const campaign = { ...world.campaign, userId: member.id };

  return {
    accountId: await connectAccount(unipile, { ...organization, member }, "linkedin"),
    mailboxId: await connectAccount(unipile, { ...organization, member }, "email"),
    start: async () => {
      const { version } = await sequenceNow(world);
      return sequenceService.start({ ...campaign, timeZone: "Europe/Berlin", version });
    },
  };
}

function invitingSteps(): { inviteId: string; steps: SequenceStep[] } {
  const { id: inviteId, steps } = addStep([], "connect");
  const behindYes = addStep(updateStep(steps, inviteId, { within: 1 }), "visit");

  return { inviteId, steps: addStep(behindYes.steps, "withdraw", { line: inviteId }).steps };
}

async function inviteAndHandOver() {
  const to = await bringLead(world);
  const { inviteId, steps } = invitingSteps();
  await runSteps(world, steps);
  expect(actsOn(world, to.person)).toEqual(["connect"]);
  await switchSequence(world, "paused");
  const next = await bringNewSender();
  await next.start();

  return { inviteId, next, to };
}

beforeEach(async () => {
  world = await openTextWorld();
});

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const losses: ReadonlyArray<{ lose: () => Promise<unknown>; when: string }> = [
  { lose: async () => disconnect(), when: "the sender disconnects LinkedIn" },
  { lose: async () => disconnect("email"), when: "the sender disconnects the mailbox" },
  {
    lose: async () => {
      const { organizationId, userId } = world.campaign;
      await organizationRosterService.leave(organizationId, userId);
    },
    when: "the sender leaves",
  },
  {
    lose: async () => {
      const { organizationId, userId } = world.campaign;
      const { owner } = world.organization;
      await organizationRosterService.removeMember(organizationId, userId, owner.id);
    },
    when: "the sender is removed",
  },
  {
    lose: async () => {
      const { organizationId, owner } = world.organization;
      const { organizationId: otherId } = await seedPaidOrganization();
      await prisma.organizationMember.create({
        data: { organizationId: otherId, role: "member", userId: owner.id },
      });
      await endPlan(world.organization);
      await organizationService.softDelete(organizationId, owner.id);
    },
    when: "the organization is deleted",
  },
  {
    lose: async () => {
      const { body } = world.unipile.remove(world.accountId);
      await unipileWebhookService.take(new TextEncoder().encode(body));
    },
    when: "Unipile says that it removed the account",
  },
  {
    lose: async () => {
      const account = await senderAccount();
      world.unipile.remove(world.accountId);
      await lookAtAccount({ ...account, unipileAccountId: world.accountId });
    },
    when: "Huglead finds out that Unipile has no such account",
  },
  {
    lose: async () => {
      const { organizationId, userId } = world.campaign;
      await setAccountStatus(world, "disconnected");
      world.unipile.remove(world.accountId);
      await expect(
        sendingService.startConnection({
          campaignId: undefined,
          kind: "linkedin",
          organizationId,
          organizationSlug: "roster",
          userId,
        }),
      ).rejects.toThrow(errors.CONFLICT);
    },
    when: "the sender signs in again to an account that Unipile no longer has",
  },
  {
    lose: async () => {
      const { organizationId, userId } = world.campaign;
      await prisma.organizationMember.deleteMany({ where: { organizationId, userId } });
      await finishRemovedAccounts();
    },
    when: "a removal that broke off is finished",
  },
  {
    lose: async () => {
      await prisma.sendingAccount.deleteMany({ where: { unipileAccountId: world.accountId } });
      await runSequences();
    },
    when: "the cron finds no account any more",
  },
];

describe("a sequence without its sender (integration)", () => {
  it.each(losses)("is paused at once when $when", async ({ lose }) => {
    const to = await bringTextLead(world);
    const { steps } = addStep(stepsRightAway("visit"), "follow", { wait: waitOf(1) });
    await runSteps(world, addStep(steps, "email").steps);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
    await expect(statusNow()).resolves.toBe("running");

    await lose();

    await expect(statusNow()).resolves.toBe("paused");
    await world.clock.pass(2 * time.ONE_DAY, 6 * time.ONE_HOUR);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
    expect(emailsTo(world, to)).toEqual([]);
  });

  it("runs on when its steps don't need the account, or the account is somebody else's", async () => {
    const { organization, unipile } = world;
    const { member, organizationId } = organization;
    await runSteps(world, stepsRightAway("visit"));
    await disconnect("email");
    await connectAccount(unipile, { ...organization, member }, "linkedin");
    await organizationRosterService.leave(organizationId, member.id);
    await world.clock.runCron();

    await expect(statusNow()).resolves.toBe("running");
  });

  it("is still edited to the end by whoever edits it, and paused then", async () => {
    const steps = stepsRightAway("visit");
    await runSteps(world, steps);
    await startEdit(world);
    await disconnect();
    await world.clock.runCron();
    await expect(sequenceNow(world)).resolves.toMatchObject({ isEditing: true });
    await changeSteps(world, addStep(steps, "follow").steps);

    await expect(endEdit(world)).resolves.toMatchObject({ isEditing: false, status: "paused" });
  });

  it("is paused when it is done with a step that the sender has no account for", async () => {
    const to = await bringTextLead(world);
    const steps = stepsRightAway("visit");
    await disconnect("email");
    await runSteps(world, steps);
    await startEdit(world);
    await changeSteps(world, addStep(steps, "email").steps);

    await expect(endEdit(world)).resolves.toMatchObject({
      isEditing: false,
      sender: { id: world.campaign.userId },
      status: "paused",
    });
    await expect(switchSequence(world, "running")).rejects.toThrow(errors.SEQUENCE_ACCOUNTS_NEEDED);

    const { organization, unipile } = world;
    const { admin: member } = organization;
    await connectAccount(unipile, { ...organization, member }, "email");
    await switchSequence(world, "running");
    await world.clock.pass(3 * time.ONE_HOUR, time.THIRTY_MINUTES);
    expect(emailsTo(world, to)).toHaveLength(1);
  });
}, 90_000);

describe("a sequence with a new sender (integration)", () => {
  it("goes on from their accounts alone, once they start it themselves", async () => {
    const to = await bringTextLead(world);
    const { steps } = addStep(stepsRightAway("visit"), "like", { wait: waitOf(1) });
    await runSteps(world, addStep(steps, "email").steps);
    await disconnect();
    const next = await bringNewSender();
    const { owner } = world.organization;
    await expect(
      sequenceService.switchTo({ ...world.campaign, status: "running", userId: owner.id }),
    ).rejects.toThrow(errors.SEQUENCE_OTHER_SENDER);

    await expect(next.start()).resolves.toMatchObject({
      sender: { id: owner.id },
      status: "running",
    });
    await world.clock.pass(time.ONE_DAY + 4 * time.ONE_HOUR, time.ONE_HOUR);

    expect(actsOn(world, to.person)).toEqual(["visit", "like"]);
    expect(emailsTo(world, to)).toMatchObject([{ accountId: next.mailboxId }]);
    await expect(
      prisma.leadStep.findMany({
        where: { leadId: to.lead.id },
        orderBy: { claimedAt: "asc" },
        select: { senderId: true, type: true },
      }),
    ).resolves.toEqual([
      { senderId: world.campaign.userId, type: "visit" },
      { senderId: owner.id, type: "like" },
      { senderId: owner.id, type: "email" },
    ]);
    await expect(switchSequence(world, "paused")).resolves.toMatchObject({ status: "paused" });
    await expect(switchSequence(world, "running")).rejects.toThrow(errors.SEQUENCE_OTHER_SENDER);
  });

  it("takes an acceptance at the old account, and goes on from the new one", async () => {
    const { next, to } = await inviteAndHandOver();
    await acceptInvitation(world, to);
    await world.clock.deliverDue();
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(actsOf(world.unipile, "visit")).toMatchObject([
      { accountId: next.accountId, personId: to.person.id },
    ]);
  });

  it("asks the old account at last whether the invitation was accepted", async () => {
    const { inviteId, to } = await inviteAndHandOver();
    const { accountId, clock, unipile } = world;
    unipile.linkedin.relate(accountId, to.person, { distance: "FIRST_DEGREE", request: null });
    await clock.pass(time.ONE_DAY + 2 * time.ONE_HOUR, time.ONE_HOUR);

    await expect(stepOf(to, inviteId)).resolves.toMatchObject({ answer: "accepted" });
    expect(actsOn(world, to.person)).toEqual(["connect", "visit"]);
  });

  it("gives the invitation up three days later when the old account stays signed out", async () => {
    const { inviteId, to } = await inviteAndHandOver();
    await setAccountStatus(world, "disconnected");
    await world.clock.pass(3 * time.ONE_DAY, 6 * time.ONE_HOUR);
    await expect(stepOf(to, inviteId)).resolves.toMatchObject({ answer: null });

    await world.clock.pass(time.ONE_DAY + 6 * time.ONE_HOUR, 6 * time.ONE_HOUR);
    await expect(stepOf(to, inviteId)).resolves.toMatchObject({ answer: "expired" });
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: inviteId, outcome: "declined" });
  });

  it("gives the invitation up at its time when the old account is gone", async () => {
    const { inviteId, to } = await inviteAndHandOver();
    await disconnect();
    await expect(statusNow()).resolves.toBe("running");
    await world.clock.pass(time.ONE_DAY - time.ONE_HOUR, 6 * time.ONE_HOUR);
    await expect(stepOf(to, inviteId)).resolves.toMatchObject({ answer: null });

    await world.clock.pass(3 * time.ONE_HOUR, time.ONE_HOUR);
    await expect(stepOf(to, inviteId)).resolves.toMatchObject({ answer: "expired" });
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: inviteId, outcome: "declined" });
  });

  it("skips a Message to somebody the new account isn't connected to", async () => {
    const to = await bringTextLead(world);
    const { id: messageId, steps } = addStep(stepsRightAway("connect"), "message", {
      wait: waitOf(1, "hours"),
    });
    await runSteps(world, addStep(steps, "visit").steps);
    await switchSequence(world, "paused");
    const next = await bringNewSender();
    world.unipile.linkedin.relate(next.accountId, to.person, { distance: "SECOND_DEGREE" });
    await next.start();
    await world.clock.pass(2 * time.ONE_HOUR, time.THIRTY_MINUTES);

    await expect(stepOf(to, messageId)).resolves.toMatchObject({
      skippedFor: "not_connected",
      state: "skipped",
    });
    expect(world.unipile.linkedin.messagesTo(to.person)).toEqual([]);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });

  it("skips a Follow-up to an email of the old mailbox", async () => {
    const to = await bringTextLead(world);
    const { id: followUpId, steps } = addStep(withDayToAnswer("email"), "followup");
    await runSteps(world, addStep(steps, "visit").steps);
    expect(emailsTo(world, to)).toMatchObject([{ accountId: world.mailboxId }]);
    await switchSequence(world, "paused");
    await (await bringNewSender()).start();
    await world.clock.pass(time.ONE_DAY + 3 * time.ONE_HOUR, time.ONE_HOUR);

    await expect(stepOf(to, followUpId)).resolves.toMatchObject({
      skippedFor: "no_thread",
      state: "skipped",
    });
    expect(emailsTo(world, to)).toHaveLength(1);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });

  it("has the limits of the new account", async () => {
    const limit = limits.MAX_CONNECTION_REQUESTS_PER_DAY;

    for (let brought = 0; brought < limit + 2; brought += 1) {
      await bringLead(world);
    }

    await runSteps(world, stepsRightAway("connect"));
    expect(actsOf(world.unipile, "connect")).toHaveLength(limit);
    await disconnect();
    const next = await bringNewSender();
    await next.start();
    await world.clock.pass(time.THIRTY_MINUTES);

    const { requests } = world.unipile.linkedin;
    expect(requests.filter(({ accountId }) => accountId === next.accountId)).toHaveLength(2);
    expect(requests).toHaveLength(limit + 2);
  });

  async function handOverAfter(steps: readonly SequenceStep[]): Promise<TextLead> {
    const to = await bringTextLead(world);
    await runSteps(world, steps);
    await switchSequence(world, "paused");
    await (await bringNewSender()).start();

    return to;
  }

  it("keeps what somebody writes to the old sender private", async () => {
    const { steps } = addStep(stepsRightAway("visit"), "like", { wait: waitOf(5) });
    const to = await handOverAfter(steps);
    await replyInChat(world, to, SECRET);

    await expectPrivate(to, "ready");
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: null });
  });

  it("still takes the answer to a text that the old sender sent for it", async () => {
    const { id: messageId, steps } = addStep(stepsRightAway("connect"), "message");
    const to = await handOverAfter(addStep(steps, "visit").steps);
    await replyInChat(world, to, "Sounds good");
    await world.clock.pass(time.THIRTY_MINUTES);

    await expect(heardFrom(world, to)).resolves.toEqual(["Sounds good"]);
    await expect(placeOf(to)).resolves.toEqual({
      endLine: messageId,
      outcome: "replied",
      stepId: null,
    });
  });
}, 90_000);

describe("an answer that the old sender gets where they signed in again (integration)", () => {
  const byEmail = (to: TextLead, change: Partial<ArrivedEmail> = {}): UnipileEvent =>
    world.unipile.answer(lastEmailTo(world, to), { body_plain: SECRET, ...change });
  const inChat = ({ person }: TextLead): UnipileEvent =>
    world.unipile.write(world.accountId, person, SECRET);

  async function handOver(): Promise<void> {
    await switchSequence(world, "paused");
    await (await bringNewSender()).start();
  }

  async function bringEmailed(): Promise<TextLead> {
    const to = await bringTextLead(world);
    await runSteps(world, withDayToAnswer("email", "email"));
    expect(emailsTo(world, to)).toHaveLength(1);
    world = await reconnect(world, "email");

    return to;
  }

  it.each<{
    answer: (to: TextLead) => UnipileEvent;
    kind: SendingAccountKind;
    sent: number;
    types: SequenceStepType[];
    what: string;
  }>([
    { answer: byEmail, kind: "email", sent: 1, types: ["email"], what: "an email" },
    { answer: inChat, kind: "linkedin", sent: 0, types: ["connect", "message"], what: "a message" },
    { answer: inChat, kind: "linkedin", sent: 0, types: ["connect"], what: "an invitation" },
  ])(
    "to $what ends the sequence, and stays private",
    async ({ answer, kind, sent, types, what }) => {
      const distance = what === "an invitation" ? "SECOND_DEGREE" : "FIRST_DEGREE";
      const to = await bringTextLead(world, { distance });
      await runSteps(world, withDayToAnswer(...types, "email"), 10 * time.ONE_MINUTE);
      expect(emailsTo(world, to)).toHaveLength(sent);
      world = await reconnect(world, kind);
      await handOver();

      const { body } = answer(to);
      await unipileWebhookService.take(new TextEncoder().encode(body));
      expect(JSON.stringify(world.clock.jobs)).not.toContain(SECRET);
      await world.clock.deliverDue();
      await passDays(world, 3);

      expect(emailsTo(world, to)).toHaveLength(sent);
      await expectPrivate(to, "replied");
      await expect(heardFrom(world, to)).resolves.toEqual([]);
      await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
    },
  );

  it("ends it for another lead with the same address, too", async () => {
    const to = await bringEmailed();
    await handOver();
    const other = await bringTextLead(world);
    await prisma.lead.update({ where: { id: other.lead.id }, data: { editedEmail: to.email } });
    await letInForLater(other);
    await expect(placeOf(other)).resolves.toMatchObject({ outcome: null });
    await deliverEvent(world, byEmail(to));

    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied" });
    await expect(placeOf(other)).resolves.toMatchObject({ outcome: "stopped", stepId: null });
  });

  it("counts while somebody edits the steps, and takes the lead on behind the reply", async () => {
    const to = await bringEmailed();
    await handOver();
    await startEdit(world);
    await deliverEvent(world, byEmail(to));
    const { steps } = await sequenceNow(world);
    await changeSteps(world, addStep(steps, "visit", { line: idAt(steps, 0) }).steps);
    await endEdit(world);
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["visit"]);
    await passDays(world, 3);
    expect(emailsTo(world, to)).toHaveLength(1);
  });

  it("counts for the email it answers, also when it has no date", async () => {
    const to = await bringEmailed();
    await handOver();
    await deliverEvent(world, byEmail(to, { date: null }));
    const { steps } = await sequenceNow(world);

    await expect(stepOf(to, idAt(steps, 0))).resolves.toMatchObject({ answer: "replied" });
  });

  it("is done with at the first try when their lead is deleted before its turn", async () => {
    const to = await bringEmailed();
    await handOver();
    await unipileWebhookService.take(new TextEncoder().encode(byEmail(to).body));
    const answers = world.clock.jobs.filter(({ type }) => type === "message.answered");
    await prisma.lead.delete({ where: { id: to.lead.id } });

    await expect(
      Promise.all(answers.map(async (job) => world.clock.deliver(job))),
    ).resolves.toEqual([true]);
  });

  it("is none when a machine wrote it, or the old sender themselves", async () => {
    const to = await bringEmailed();
    await handOver();
    await deliverEvent(
      world,
      byEmail(to, { headers: [{ name: "Auto-Submitted", value: "auto-replied" }] }),
    );
    await deliverEvent(world, byEmail(to, { folders: ["folder_sent"] }));
    await expectPrivate(to, "contacted");

    await passDays(world, 2);
    expect(emailsTo(world, to)).toHaveLength(2);
  });

  it("counts once, also when they file it in another folder later", async () => {
    const to = await bringEmailed();
    await handOver();
    const theirs = { message_id: "<theirs@mail.example>" };
    await deliverEvent(world, byEmail(to, theirs));
    await leadService.setStatus(viewerOf(world, to), "contacted");
    await deliverEvent(world, byEmail(to, { ...theirs, id: "email_filed" }));

    await expectPrivate(to, "contacted");
  });

  it("is still found in another folder when Huglead kept it before", async () => {
    const to = await bringEmailed();
    const theirs = { message_id: "<theirs@mail.example>" };
    await replyByEmail(world, to, theirs);
    await handOver();
    await deliverEvent(world, byEmail(to, { ...theirs, id: "email_filed" }));

    await expect(
      prisma.leadMessage.findFirstOrThrow({
        where: { direction: "incoming", leadId: to.lead.id },
      }),
    ).resolves.toMatchObject({ unipileMessageId: "email_filed" });
    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "replied" });
  });
}, 90_000);
