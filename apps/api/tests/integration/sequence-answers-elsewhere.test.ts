import { prisma, repositories } from "@huglead/db";
import { httpStatus, limits, time } from "@huglead/shared/constants";
import type { SequenceStep, SequenceStepType } from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { profileLimitOf } from "../../src/engine/sending/daily-limit.js";
import { sequenceConstants } from "../../src/engine/sequences/constants.js";
import { claimPlaces } from "../../src/lib/claim-places.js";
import { leadMessageService } from "../../src/services/index.js";
import { answerSeen, leadState } from "../helpers/lead-email.js";
import { profileReads } from "../helpers/lead-linkedin.js";
import {
  heardFrom,
  passDays,
  reconnect,
  viewerOf,
  withDayToAnswer,
  writeFresh,
} from "../helpers/sequence-incoming.js";
import { addStep, idAt, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  deliverEvent,
  emailsTo,
  openTextWorld,
  replyByEmail,
  replyInChat,
  runSteps,
  type TextLead,
  textsTo,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import {
  actsOn,
  closeSequenceWorld,
  placeOf,
  setAccountStatus,
  stepOf,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { sendingAccount } = repositories;

let world: TextWorld;

/** Takes places of the profiles that LinkedIn lets the sender read in a day. */
async function readProfiles(count: number): Promise<void> {
  const account = await sendingAccount.findByUnipileAccountId(world.accountId);
  const limit = profileLimitOf({ id: "", providerUserId: account?.providerUserId ?? null });

  for (let read = 0; read < count; read += 1) {
    await claimPlaces([limit], { id: randomUUID() });
  }
}

/** An email that goes out while LinkedIn is signed out, and a Follow-up three days later. */
async function emailWithoutLinkedin(ms?: number): Promise<SequenceStep[]> {
  const { steps } = addStep(withDayToAnswer("email"), "followup", { wait: waitOf(2) });
  await setAccountStatus(world, "disconnected");
  await runSteps(world, steps, ms);

  return steps;
}

async function statusOf(unipileAccountId: string): Promise<string | undefined> {
  return (await sendingAccount.findByUnipileAccountId(unipileAccountId))?.status;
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

describe("an answer to emails on LinkedIn (integration)", () => {
  it("stops them, although nothing else happened there before", async () => {
    const to = await bringTextLead(world);
    const steps = withDayToAnswer("email", "followup", "followup");
    await runSteps(world, steps);
    expect(emailsTo(world, to)).toHaveLength(1);

    await replyInChat(world, to, "Got your email");
    await passDays(world, 4);

    expect(emailsTo(world, to)).toHaveLength(1);
    await expect(heardFrom(world, to)).resolves.toEqual(["Got your email"]);
    await expect(stepOf(to, idAt(steps, 0))).resolves.toMatchObject({ answer: "replied" });
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "replied" });
  });

  it("costs one look at the profile, however many emails go out", async () => {
    const to = await bringTextLead(world);
    const gone = await bringTextLead(world);
    world.unipile.linkedin.leave(gone.person);
    await runSteps(world, withDayToAnswer("email", "followup"));
    await passDays(world, 1);

    expect(emailsTo(world, to)).toHaveLength(2);
    expect(emailsTo(world, gone)).toHaveLength(2);
    expect(profileReads(world.unipile)).toHaveLength(2);
  });

  it("is worth waiting for a place to look at the profile", async () => {
    const to = await bringTextLead(world);
    await readProfiles(limits.MAX_LINKEDIN_PROFILES_PER_DAY);
    await runSteps(world, withDayToAnswer("email", "visit"), time.ONE_HOUR);
    expect(emailsTo(world, to)).toEqual([]);
    await passDays(world, 1);
    expect(emailsTo(world, to)).toHaveLength(1);
  });

  it("counts although LinkedIn was away when the email went out", async () => {
    const to = await bringTextLead(world);
    const steps = await emailWithoutLinkedin();
    expect(emailsTo(world, to)).toHaveLength(1);
    expect(profileReads(world.unipile)).toEqual([]);

    await setAccountStatus(world, "running");
    await world.clock.pass(time.TEN_MINUTES);
    expect(profileReads(world.unipile)).toHaveLength(1);
    await replyInChat(world, to, "Got your email");
    await passDays(world, 3);

    expect(emailsTo(world, to)).toHaveLength(1);
    await expect(heardFrom(world, to)).resolves.toEqual(["Got your email"]);
    await expect(stepOf(to, idAt(steps, 0))).resolves.toMatchObject({ answer: "replied" });
  });

  it("takes a few looks at a time once LinkedIn is back, and one for each lead", async () => {
    const { peopleMetLaterPerRun: perRun } = sequenceConstants;
    const gone = await bringTextLead(world);
    world.unipile.linkedin.leave(gone.person);

    for (let more = 0; more < perRun; more += 1) {
      await bringTextLead(world);
    }

    await emailWithoutLinkedin(time.ONE_HOUR);
    expect(world.unipile.mailboxes.sent).toHaveLength(perRun + 1);
    await setAccountStatus(world, "running");
    await world.clock.runCron();
    expect(profileReads(world.unipile)).toHaveLength(perRun);
    await world.clock.pass(time.ONE_HOUR);
    expect(profileReads(world.unipile)).toHaveLength(perRun + 1);
  });

  it("leaves half of the profiles for the steps, and looks when a place is free", async () => {
    const to = await bringTextLead(world);
    await emailWithoutLinkedin();
    await readProfiles(sequenceConstants.peopleMetLaterPerDay);
    await setAccountStatus(world, "running");
    const next = await bringTextLead(world);
    await world.clock.pass(time.ONE_HOUR);
    expect(profileReads(world.unipile)).toHaveLength(1);
    expect(profileReads(world.unipile)[0]?.url).toContain(next.person.slug);

    await passDays(world, 1);
    await replyInChat(world, to);
    await expect(heardFrom(world, to)).resolves.toEqual(["Sounds good"]);
  });

  it("isn't looked for again on the day of a look that failed", async () => {
    const to = await bringTextLead(world);
    await emailWithoutLinkedin();
    await setAccountStatus(world, "running");
    world.unipile.failNextWith({ status: httpStatus.BAD_GATEWAY, type: "provider/unknown_error" });
    await world.clock.pass(20 * time.ONE_HOUR, time.ONE_HOUR);
    expect(profileReads(world.unipile)).toHaveLength(1);
    expect(emailsTo(world, to)).toHaveLength(1);

    await world.clock.pass(6 * time.ONE_HOUR, time.ONE_HOUR);
    expect(profileReads(world.unipile)).toHaveLength(2);
    await replyInChat(world, to);
    await expect(heardFrom(world, to)).resolves.toEqual(["Sounds good"]);
  });

  it("stops no email for good when the profile can't be read", async () => {
    const to = await bringTextLead(world);
    const steps = withDayToAnswer("email", "visit");
    const failure = { status: httpStatus.BAD_GATEWAY, type: "provider/unknown_error" };
    Array.from({ length: 4 }, () => failure).forEach((one) => world.unipile.failNextWith(one));
    await runSteps(world, steps, 2 * time.ONE_HOUR);
    expect(emailsTo(world, to)).toEqual([]);

    await world.clock.pass(3 * time.ONE_HOUR);
    expect(emailsTo(world, to)).toHaveLength(1);
  });

  it("says that LinkedIn signed the member out, and not their mailbox", async () => {
    const to = await bringTextLead(world);
    world.unipile.failNextWith({
      status: httpStatus.UNAUTHORIZED,
      type: "provider/invalid_credentials",
    });
    await runSteps(world, withDayToAnswer("email", "visit"), 2 * time.ONE_HOUR);

    expect(emailsTo(world, to)).toHaveLength(1);
    await expect(statusOf(world.accountId)).resolves.toBe("disconnected");
    await expect(statusOf(world.mailboxId)).resolves.toBe("running");
  });
}, 90_000);

describe("somebody who got no text yet and writes by themselves (integration)", () => {
  const quiet = ["visit", "like", "follow"] as const;

  /** One step without words, and an email a day later. */
  async function runQuiet(type: (typeof quiet)[number] = "visit"): Promise<TextLead> {
    const to = await bringTextLead(world);
    const { steps } = addStep(stepsRightAway(type), "email", { wait: waitOf(1) });
    await runSteps(world, steps);
    expect(actsOn(world, to.person)).toEqual([type]);

    return to;
  }

  it.each(quiet)("ends the sequence on LinkedIn after a %s, and gets an answer", async (type) => {
    const to = await runQuiet(type);
    await replyInChat(world, to, "Who are you?");
    await passDays(world, 2);

    expect(textsTo(world, to)).toEqual([]);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
    await expect(leadState(to.lead.id)).resolves.toMatchObject({
      sentChannel: null,
      status: "replied",
    });

    const { messages } = await leadMessageService.conversation(viewerOf(world, to));
    expect(messages).toMatchObject([{ channel: "direct", text: "Who are you?" }]);
    await leadMessageService.answer(viewerOf(world, to), answerSeen(messages, "I am Ada"));
    expect(world.unipile.linkedin.textsTo(to.person)).toEqual(["I am Ada"]);
  });

  it("goes on where a reply to the last email goes, when they write a new one", async () => {
    const to = await bringTextLead(world);
    const first = withDayToAnswer("email");
    const line = idAt(first, 0);
    const { steps } = addStep(first, "visit", { line });
    await runSteps(world, addStep(steps, "email").steps);
    expect(emailsTo(world, to)).toHaveLength(1);
    await writeFresh(world, { email: to.email.toUpperCase() });
    await passDays(world, 2);

    expect(emailsTo(world, to)).toHaveLength(1);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
    await expect(heardFrom(world, to)).resolves.toEqual(["How much is it?"]);
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: line, outcome: "replied" });
    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "replied" });
  });
}, 90_000);

describe("an answer after the account was connected again (integration)", () => {
  it.each([false, true])(
    "counts by email, and the old one is deleted: %s",
    async (isOldOneGone) => {
      const to = await bringTextLead(world);
      const steps = withDayToAnswer("email", "email");
      await runSteps(world, steps);
      world = await reconnect(world, "email", isOldOneGone);
      await replyByEmail(world, to, { body_plain: "Sounds good" });
      await passDays(world, 3);

      expect(emailsTo(world, to)).toHaveLength(1);
      await expect(heardFrom(world, to)).resolves.toEqual(["Sounds good"]);
      await expect(stepOf(to, idAt(steps, 0))).resolves.toMatchObject({ answer: "replied" });
      await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
    },
  );

  it.each<[string, SequenceStepType[], number]>([
    ["an invitation", ["connect"], 4 * time.ONE_MINUTE],
    ["a message", ["connect", "message"], time.TEN_MINUTES],
    ["a visit", ["visit"], 4 * time.ONE_MINUTE],
  ])("counts on LinkedIn after %s", async (what, types, ms) => {
    const distance = what === "an invitation" ? "SECOND_DEGREE" : "FIRST_DEGREE";
    const to = await bringTextLead(world, { distance });
    await runSteps(world, withDayToAnswer(...types, "email"), ms);
    expect(textsTo(world, to)).toHaveLength(what === "a message" ? 1 : 0);
    await setAccountStatus({ ...world, accountId: world.mailboxId }, "disconnected");
    world = await reconnect(world, "linkedin", true);
    await replyInChat(world, to);
    await setAccountStatus({ ...world, accountId: world.mailboxId }, "running");
    await passDays(world, 3);

    expect(emailsTo(world, to)).toEqual([]);
    await expect(heardFrom(world, to)).resolves.toEqual(["Sounds good"]);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
  });

  it("shows once when the new one brings it again", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, withDayToAnswer("connect", "message"));
    const { linkedin } = world.unipile;
    const chat = linkedin.openChat(world.accountId, to.person);
    const message = linkedin.addMessage(chat, to.person.id, { text: "Sounds good" });
    await deliverEvent(world, world.unipile.messageEvent(message));
    await world.clock.pass(time.TEN_MINUTES);
    world = await reconnect(world, "linkedin");
    await deliverEvent(world, world.unipile.messageEvent(message));

    await expect(heardFrom(world, to)).resolves.toEqual(["Sounds good"]);
  });
}, 90_000);
