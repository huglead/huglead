import { prisma, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { ROOT_LINE, updateStep } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leadMessageService } from "../../src/services/index.js";
import { answerSeen, leadState } from "../helpers/lead-email.js";
import { addStep, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  deliverEvent,
  emailsTo,
  lastEmailTo,
  openTextWorld,
  replyByEmail,
  replyInChat,
  runSteps,
  stepMessagesOf,
  textsTo,
  type TextLead,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import {
  actsOn,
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

const { leadMessage, leadStep } = repositories;

const channels = ["LinkedIn", "email"] as const;

let world: TextWorld;

interface Path {
  emailId: string;
  messageId: string;
  /** Likes on the path of who replied to the message, visits for the email. */
  steps: SequenceStep[];
}

/** A message, then an email, each with its own step for whoever replies to it, and a Follow-up. */
function pathSteps(): Path {
  const { id: messageId, steps: first } = addStep(stepsRightAway("connect"), "message");
  const { steps: liked } = addStep(updateStep(first, messageId, { within: 1 }), "like", {
    line: messageId,
  });
  const { id: emailId, steps: second } = addStep(liked, "email");
  const { steps: visited } = addStep(updateStep(second, emailId, { within: 1 }), "visit", {
    line: emailId,
  });

  return { emailId, messageId, steps: addStep(visited, "followup").steps };
}

async function reply(channel: (typeof channels)[number], to: TextLead): Promise<void> {
  await (channel === "LinkedIn" ? replyInChat(world, to) : replyByEmail(world, to));
}

async function passDays(days: number): Promise<void> {
  await world.clock.pass(days * time.ONE_DAY + 2 * time.ONE_HOUR, 2 * time.ONE_HOUR);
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

describe("a reply (integration)", () => {
  it.each(channels)("on %s takes the lead to the path of the text it answers", async (channel) => {
    const to = await bringTextLead(world);
    const { emailId, messageId, steps } = pathSteps();
    await runSteps(world, steps);

    if (channel === "email") {
      await passDays(1);
      expect(emailsTo(world, to)).toHaveLength(1);
    }

    await reply(channel, to);
    const sent = textsTo(world, to);
    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "replied" });
    await passDays(4);

    expect(textsTo(world, to)).toEqual(sent);
    expect(actsOn(world, to.person)).toEqual([channel === "email" ? "visit" : "like"]);
    const answered = channel === "email" ? emailId : messageId;
    await expect(stepOf(to, answered)).resolves.toMatchObject({ answer: "replied" });
    await expect(placeOf(to)).resolves.toEqual({
      endLine: answered,
      outcome: "replied",
      stepId: null,
    });
  });

  it("goes to the text it answers, however long ago that was", async () => {
    const to = await bringTextLead(world);
    const { messageId, steps } = pathSteps();
    await runSteps(world, steps, time.ONE_DAY + 2 * time.ONE_HOUR, time.THIRTY_MINUTES);
    expect(emailsTo(world, to)).toHaveLength(1);

    await replyInChat(world, to);
    await passDays(2);

    expect(actsOn(world, to.person)).toEqual(["like"]);
    expect(emailsTo(world, to)).toHaveLength(1);
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: messageId, outcome: "replied" });
  });

  it("to a text that isn't in the sequence any more is the end", async () => {
    const to = await bringTextLead(world);
    const { campaignId } = world.campaign;
    const steps = stepsRightAway("email", "visit");
    await runSteps(world, steps);
    const { id: changeId } = await prisma.sequenceChange.create({
      data: { campaignId, steps: steps.slice(1), template: "blank" },
    });
    await prisma.campaignSequence.update({ where: { campaignId }, data: { changeId } });
    await replyByEmail(world, to);
    await passDays(4);

    expect(actsOn(world, to.person)).toEqual([]);
    await expect(placeOf(to)).resolves.toEqual({
      endLine: ROOT_LINE,
      outcome: "replied",
      stepId: null,
    });
  });

  it("without a step on its path is the end", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, stepsRightAway("email", "visit"));
    await replyByEmail(world, to);
    await passDays(4);

    expect(actsOn(world, to.person)).toEqual([]);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
  });

  it("moves somebody who had finished without one", async () => {
    const to = await bringTextLead(world);
    const { id: line, steps } = addStep([], "email");
    await runSteps(
      world,
      addStep(updateStep(steps, line, { within: 1 }), "visit", { line }).steps,
      time.ONE_DAY + 2 * time.ONE_HOUR,
      time.THIRTY_MINUTES,
    );
    await expect(placeOf(to)).resolves.toEqual({
      endLine: ROOT_LINE,
      outcome: "quiet",
      stepId: null,
    });

    await replyByEmail(world, to);
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["visit"]);
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: line, outcome: "replied" });
  });

  it("moves nobody who was stopped", async () => {
    const to = await bringTextLead(world);
    const { id: line, steps } = addStep([], "email");
    await runSteps(world, addStep(steps, "visit", { line }).steps);
    await prisma.lead.update({ where: { id: to.lead.id }, data: { status: "hidden" } });
    await world.clock.pass(time.TEN_MINUTES);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped" });

    await replyByEmail(world, to);
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(world, to.person)).toEqual([]);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped", stepId: null });
  });

  it("in two parts moves nobody the second time, and nothing repeats", async () => {
    const to = await bringTextLead(world);
    const { id: line, steps } = addStep([], "email");
    const longPath = addStep(addStep(steps, "visit", { line }).steps, "follow", { line });
    await runSteps(world, longPath.steps);
    await replyByEmail(world, to, { body_plain: "Sounds good" });
    await world.clock.pass(time.TEN_MINUTES);
    await replyByEmail(world, to, { body_plain: "When do you have time?" });
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["visit", "follow"]);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
  });

  it("to a text on the path of a reply counts for that text", async () => {
    const to = await bringTextLead(world);
    const { id: line, steps } = addStep([], "email");
    const { id: answerId, steps: answered } = addStep(steps, "followup", { line });
    await runSteps(world, addStep(answered, "visit", { line: answerId }).steps);
    await replyByEmail(world, to);
    await world.clock.pass(time.THIRTY_MINUTES);
    expect(emailsTo(world, to)).toHaveLength(2);
    expect(actsOn(world, to.person)).toEqual([]);

    await replyByEmail(world, to);
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["visit"]);
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: answerId, outcome: "replied" });
  });

  it("that comes twice changes nothing the second time", async () => {
    const to = await bringTextLead(world);
    const { id: line, steps } = addStep([], "email");
    await runSteps(world, addStep(steps, "visit", { line }).steps);
    const event = world.unipile.answer(lastEmailTo(world, to));
    await deliverEvent(world, event);
    await world.clock.pass(time.THIRTY_MINUTES);
    const place = await placeOf(to);
    await deliverEvent(world, event);
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["visit"]);
    await expect(placeOf(to)).resolves.toEqual(place);
  });

  it("by a machine changes nothing", async () => {
    const to = await bringTextLead(world);
    const { id: line, steps } = addStep([], "email");
    const { steps: all } = addStep(updateStep(steps, line, { within: 1 }), "visit", { line });
    await runSteps(world, addStep(all, "follow").steps);
    await replyByEmail(world, to, {
      headers: [{ name: "Auto-Submitted", value: "auto-replied" }],
    });
    await passDays(2);

    expect(actsOn(world, to.person)).toEqual(["follow"]);
    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "contacted" });
  });

  it("while the sequence is paused moves the lead once it goes on", async () => {
    const to = await bringTextLead(world);
    const { id: line, steps } = addStep([], "email");
    await runSteps(world, addStep(addStep(steps, "visit", { line }).steps, "follow").steps);
    await switchSequence(world, "paused");
    await replyByEmail(world, to);
    await world.clock.pass(time.THIRTY_MINUTES);
    expect(actsOn(world, to.person)).toEqual([]);

    await switchSequence(world, "running");
    await world.clock.pass(time.THIRTY_MINUTES);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });

  it("isn't given up on while the mailbox is signed out", async () => {
    const to = await bringTextLead(world);
    const { id: line, steps } = addStep([], "email");
    await runSteps(world, addStep(updateStep(steps, line, { within: 1 }), "visit").steps);
    await setAccountStatus({ ...world, accountId: world.mailboxId }, "disconnected");
    await passDays(3);
    expect(actsOn(world, to.person)).toEqual([]);

    await setAccountStatus({ ...world, accountId: world.mailboxId }, "running");
    await world.clock.pass(20 * time.ONE_HOUR, time.ONE_HOUR);
    expect(actsOn(world, to.person)).toEqual([]);
    await passDays(1);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });

  it.each(["time to answer", "wait before the next email"])(
    "from while the mailbox was signed out still counts when the %s is long over",
    async (what) => {
      const isWaiting = what !== "time to answer";
      const mailbox = { ...world, accountId: world.mailboxId };
      const to = await bringTextLead(world);
      const { id, steps } = addStep([], "email");
      const email = updateStep(steps, id, { within: 1 });
      const between = isWaiting ? addStep(email, "visit").steps : email;
      const { steps: all } = addStep(between, "followup", isWaiting ? { wait: waitOf(2) } : {});
      await runSteps(world, all, time.TEN_MINUTES);

      if (isWaiting) {
        await passDays(1);
        expect(actsOn(world, to.person)).toEqual(["visit"]);
      }

      await setAccountStatus(mailbox, "disconnected");
      await passDays(5);
      await setAccountStatus(mailbox, "running");
      await world.clock.pass(time.THIRTY_MINUTES);
      expect(emailsTo(world, to)).toHaveLength(1);
      await replyByEmail(world, to);
      await passDays(4);

      expect(emailsTo(world, to)).toHaveLength(1);
      await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
    },
  );

  it("without any text of the sequence ends the way of the lead", async () => {
    const to = await bringTextLead(world, { distance: "SECOND_DEGREE" });
    const { steps } = addStep(stepsRightAway("connect"), "message", { wait: waitOf(1) });
    await runSteps(world, steps);
    await replyInChat(world, to, "Who are you?");
    world.unipile.linkedin.relate(world.accountId, to.person, { distance: "FIRST_DEGREE" });
    await passDays(3);

    expect(textsTo(world, to)).toEqual([]);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
  });
}, 90_000);

describe("a chat message after something that was sent another way (integration)", () => {
  /** A visit makes the profile known, and whoever answers the email is followed. */
  async function sendEmailTo(to: TextLead): Promise<string> {
    const { id, steps } = addStep(stepsRightAway("visit"), "email");
    const { steps: followed } = addStep(updateStep(steps, id, { within: 1 }), "follow", {
      line: id,
    });
    await runSteps(world, addStep(followed, "followup").steps);
    expect(emailsTo(world, to)).toHaveLength(1);

    return id;
  }

  it("answers the last email, and can be answered in the chat", async () => {
    const to = await bringTextLead(world);
    const emailId = await sendEmailTo(to);
    await replyInChat(world, to, "Got your email");
    await passDays(2);

    expect(emailsTo(world, to)).toHaveLength(1);
    expect(actsOn(world, to.person)).toEqual(["visit", "follow"]);
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: emailId, outcome: "replied" });
    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "replied" });

    const { id: leadId, organizationId } = to.lead;
    const viewer = { leadId, organizationId, userId: world.campaign.userId };
    const { messages } = await leadMessageService.conversation(viewer);
    expect(messages.at(-1)).toMatchObject({
      channel: "direct",
      direction: "incoming",
      text: "Got your email",
    });
    await leadMessageService.answer(viewer, answerSeen(messages, "Great"));
    expect(world.unipile.linkedin.textsTo(to.person)).toEqual(["Great"]);
  });

  it("ends the way of a lead who only got a comment", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, stepsRightAway("comment", "email"), 4 * time.ONE_MINUTE);
    expect(textsTo(world, to)).toMatchObject([{ type: "comment" }]);
    await replyInChat(world, to);
    await passDays(1);

    expect(textsTo(world, to)).toHaveLength(1);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
  });

  it.each([
    {
      change: async ({ lead }: TextLead) => {
        const data = { personKey: "https://linkedin.com/in/somebody-else" };
        await prisma.lead.update({ where: { id: lead.id }, data });
      },
      what: "from another profile than the lead has now",
    },
    {
      change: async ({ person }: TextLead) => {
        world.unipile.linkedin.chatWith(world.accountId, [person], "group");
      },
      what: "in a group",
    },
  ])("$what is no reply", async ({ change }) => {
    const { accountId, unipile } = world;
    const to = await bringTextLead(world);
    await sendEmailTo(to);
    await change(to);
    const { linkedin } = unipile;
    const chat = linkedin.chatsWith(to.person).at(0) ?? linkedin.chatWith(accountId, [to.person]);
    const message = linkedin.addMessage(chat, to.person.id, { text: "Hello everybody" });
    await deliverEvent(world, unipile.messageEvent(message));

    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "contacted" });
  });
}, 60_000);

describe("a reply at the worst moment (integration)", () => {
  async function secondEmail(): Promise<{ firstId: string; steps: SequenceStep[]; to: TextLead }> {
    const to = await bringTextLead(world);
    const { id: firstId, steps } = addStep([], "email");
    const { steps: visited } = addStep(updateStep(steps, firstId, { within: 1 }), "visit", {
      line: firstId,
    });

    return { firstId, steps: addStep(visited, "followup").steps, to };
  }

  it.each(["before the claim", "after the claim"])(
    "%s of the next text keeps that text from going out",
    async (moment) => {
      const { steps, to } = await secondEmail();
      await runSteps(world, steps);
      const claim = leadStep.claim.bind(leadStep);
      vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
        const isClaimed = moment === "after the claim" && (await claim(step));
        await replyByEmail(world, to);
        return isClaimed || claim(step);
      });
      await passDays(3);

      expect(leadStep.claim).toHaveBeenCalled();
      expect(emailsTo(world, to)).toHaveLength(1);
      expect(actsOn(world, to.person)).toEqual(["visit"]);
      await expect(stepMessagesOf(to)).resolves.toHaveLength(1);
    },
  );

  it("while the next text is going out can't call it back, and nothing else follows", async () => {
    const { firstId, steps, to } = await secondEmail();
    await runSteps(world, steps);
    const claimStep = leadMessage.claimStep.bind(leadMessage);
    vi.spyOn(leadMessage, "claimStep").mockImplementationOnce(async (press) => {
      const isClaimed = await claimStep(press);
      await replyByEmail(world, to);
      return isClaimed;
    });
    await passDays(4);

    expect(emailsTo(world, to)).toHaveLength(2);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: firstId, outcome: "replied" });
  });
}, 90_000);

describe("an email that comes back (integration)", () => {
  it("takes the lead on at once, and no other email goes to that address", async () => {
    const to = await bringTextLead(world);
    const { id: line, steps } = addStep([], "email");
    const { id: secondId, steps: longer } = addStep(
      addStep(addStep(steps, "like", { line }).steps, "followup").steps,
      "email",
    );
    await runSteps(world, addStep(longer, "visit").steps);
    const bounce = world.unipile.bounce(lastEmailTo(world, to));
    await deliverEvent(world, bounce);
    await prisma.lead.update({
      where: { id: to.lead.id },
      data: { editedEmail: to.email.toUpperCase() },
    });
    await world.clock.pass(time.THIRTY_MINUTES);
    await deliverEvent(world, bounce);

    await expect(stepOf(to, line)).resolves.toMatchObject({ answer: "bounced" });
    await expect(stepOf(to, secondId)).resolves.toMatchObject({
      skippedFor: "came_back",
      state: "skipped",
    });
    expect(world.unipile.mailboxes.sent).toHaveLength(1);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });

  it("takes contacted back when nothing else reached the lead", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, stepsRightAway("email"));
    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "contacted" });
    await deliverEvent(world, world.unipile.bounce(lastEmailTo(world, to)));

    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "ready" });
  });

  it("leaves somebody contacted who got a message before", async () => {
    const to = await bringTextLead(world);
    const { id, steps } = addStep(stepsRightAway("connect"), "message");
    const all = addStep(updateStep(steps, id, { within: 1 }), "email").steps;
    await runSteps(world, all, time.ONE_DAY + 2 * time.ONE_HOUR, time.THIRTY_MINUTES);
    await deliverEvent(world, world.unipile.bounce(lastEmailTo(world, to)));
    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "contacted" });
  });
}, 60_000);
