import { prisma, repositories, type SendingAccountKind } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "../../src/env.js";
import {
  leadMessageService,
  leadService,
  unipileWebhookService,
} from "../../src/services/index.js";
import type { ArrivedEmail } from "../helpers/fake-mailboxes.js";
import type { UnipileEvent } from "../helpers/fake-unipile.js";
import { routeFetch } from "../helpers/fetch-routes.js";
import { answerSeen, leadState, SUBJECT, TEXT } from "../helpers/lead-email.js";
import { DIRECT_TEXT, seenMessage } from "../helpers/lead-linkedin.js";
import { connectAccount } from "../helpers/send-world.js";
import {
  expectPrivate,
  freshEmail,
  heardFrom,
  isStored,
  passDays,
  reconnect,
  SECRET,
  viewerOf,
  withDayToAnswer,
  writeFresh,
} from "../helpers/sequence-incoming.js";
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
  type TextLead,
  textsTo,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import {
  actsOn,
  closeSequenceWorld,
  NOON,
  placeOf,
  SEQUENCE_FLAGS,
  switchSequence,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const FLAGS_URL = "https://eu.i.posthog.com/flags?v=2";

let world: TextWorld;

async function bringDraftedLead(): Promise<TextLead> {
  const to = await bringTextLead(world);
  const messages = {
    direct: { subject: null, templateVersion: 1, text: DIRECT_TEXT },
    email: { subject: SUBJECT, templateVersion: 1, text: TEXT },
  };
  await prisma.lead.update({ where: { id: to.lead.id }, data: { messages } });

  return to;
}

const byHand = {
  email: async (to: TextLead): Promise<void> => {
    const seen = { address: to.email, after: null, subject: SUBJECT, text: TEXT };
    await leadMessageService.sendEmail(viewerOf(world, to), seen);
    expect(textsTo(world, to).map(({ text }) => text)).toContain(TEXT);
  },
  message: async (to: TextLead): Promise<void> => {
    await leadMessageService.sendMessage(viewerOf(world, to), seenMessage(to));
    expect(textsTo(world, to).map(({ text }) => text)).toContain(DIRECT_TEXT);
  },
};

async function take({ body }: UnipileEvent): Promise<void> {
  await unipileWebhookService.take(new TextEncoder().encode(body));
}

function failToReadFlagOnce(): void {
  let failuresLeft = SEQUENCE_FLAGS.length;
  env.FEATURE_FLAGS_ON = [];
  env.POSTHOG_KEY = "phc_test";
  routeFetch(FLAGS_URL, async () => {
    if (failuresLeft > 0) {
      failuresLeft -= 1;
      throw new TypeError("PostHog is away");
    }

    const flags = SEQUENCE_FLAGS.map((flag) => [flag, { enabled: true }]);
    return Response.json({ flags: Object.fromEntries(flags) });
  });
}

beforeEach(async () => {
  world = await openTextWorld();
});

afterEach(async () => {
  env.POSTHOG_KEY = undefined;
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

interface Path {
  arrive: (to: TextLead) => UnipileEvent;
  prepare?: () => Promise<void>;
  what: string;
}

interface MailPath extends Path {
  arrive: (to: TextLead, change?: Partial<ArrivedEmail>) => UnipileEvent;
}

const mailPaths: readonly MailPath[] = [
  {
    arrive: (to, change) => freshEmail(world, to, { body_plain: SECRET, ...change }),
    what: "a new email",
  },
  {
    arrive: (to, change) =>
      world.unipile.answer(lastEmailTo(world, to), { body_plain: SECRET, ...change }),
    prepare: async () => {
      world = await reconnect(world, "email", false, { name: "ada@elsewhere.example" });
    },
    what: "an answer in another mailbox that the member connected since",
  },
];

const paths: readonly Path[] = [
  {
    arrive: ({ person }) => world.unipile.write(world.accountId, person, SECRET),
    what: "a LinkedIn message",
  },
  ...mailPaths,
];

async function bringReached({ prepare }: Path): Promise<TextLead> {
  const to = await bringDraftedLead();
  await runSteps(world, withDayToAnswer("visit", "email", "followup"));
  expect(actsOn(world, to.person)).toEqual(["visit"]);
  expect(emailsTo(world, to)).toHaveLength(1);
  await prepare?.();

  return to;
}

const holds: ReadonlyArray<{ hold: () => Promise<unknown>; when: string }> = [
  { hold: async () => switchSequence(world, "paused"), when: "it is paused" },
  {
    hold: async () => {
      const { campaignId } = world.campaign;
      const editingSince = new Date();
      await prisma.campaignSequence.update({ where: { campaignId }, data: { editingSince } });
    },
    when: "its steps are being edited",
  },
];

describe("whoever a sequence reached may stop it (integration)", () => {
  it.each(paths)("with $what", async (path) => {
    const to = await bringReached(path);
    await deliverEvent(world, path.arrive(to));

    await expect(heardFrom(world, to)).resolves.toEqual([SECRET]);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "replied" });
    await passDays(world, 2);
    expect(emailsTo(world, to)).toHaveLength(1);
  });

  it.each(paths.flatMap((path) => holds.map((hold) => ({ ...hold, path, ...path }))))(
    "with $what while $when",
    async ({ hold, path }) => {
      const to = await bringReached(path);
      await hold();
      await deliverEvent(world, path.arrive(to));

      await expect(heardFrom(world, to)).resolves.toEqual([SECRET]);
      await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "replied" });
    },
  );

  it.each(paths)("with $what, although PostHog is away when it comes in", async (path) => {
    const to = await bringReached(path);
    const event = path.arrive(to);
    failToReadFlagOnce();
    await expect(take(event)).rejects.toThrow("PostHog is away");
    await take(event);
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    failToReadFlagOnce();
    await world.clock.deliverDue();

    await expect(heardFrom(world, to)).resolves.toEqual([SECRET]);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
  });

  it.each(mailPaths)("with $what, which gets its answer also in another folder", async (path) => {
    const to = await bringReached(path);
    const theirs = { message_id: "<theirs@mail.example>" };
    await deliverEvent(world, path.arrive(to, theirs));
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
    const filed = { ...theirs, folders: ["folder_plain"], id: "email_filed" };
    await deliverEvent(world, path.arrive(to, filed));

    const { messages } = await leadMessageService.conversation(viewerOf(world, to));
    await leadMessageService.answer(viewerOf(world, to), answerSeen(messages, "It is free"));
    await expect(heardFrom(world, to)).resolves.toEqual([SECRET]);
    expect(lastEmailTo(world, to)).toMatchObject({
      plain_text: "It is free",
      reply_to_provider_id: "email_filed",
    });
  });

  it.each(["recordOutcome", "takeReply"])(
    "although the job breaks off right before %s",
    async (step) => {
      const to = await bringTextLead(world);
      await runSteps(world, withDayToAnswer("visit", "email", "followup"));
      const spy =
        step === "takeReply"
          ? vi.spyOn(repositories.leadStep, "saveReply")
          : vi.spyOn(repositories.lead, "updateIfOutcomeUnchanged");
      spy.mockRejectedValueOnce(new Error("The database is away"));
      await replyInChat(world, to, SECRET);

      expect(spy).toHaveBeenCalledTimes(2);
      await expect(heardFrom(world, to)).resolves.toEqual([SECRET]);
      await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied" });
      await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "replied" });
    },
  );
}, 90_000);

const decide = {
  hide: async ({ lead: { id } }: TextLead) =>
    prisma.lead.update({ where: { id }, data: { status: "hidden" } }),
  reject: async ({ lead: { id: leadId } }: TextLead) =>
    leadService.reject({ ...world.campaign, isPreview: false, leadId }, { reason: null }),
  win: async ({ lead: { id: leadId } }: TextLead) =>
    leadService.setStatus({ ...world.campaign, leadId }, "won"),
};

const endings: ReadonlyArray<{ end: (to: TextLead) => Promise<unknown>; when: string }> = [
  { end: decide.reject, when: "the lead was rejected" },
  { end: decide.hide, when: "the lead was hidden" },
  { end: decide.win, when: "the lead was won" },
  {
    end: async (to) => {
      await replyInChat(world, to, "No, thanks");
      await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied" });
    },
    when: "the lead has replied",
  },
  {
    end: async (to) => {
      await passDays(world, 4, 6 * time.ONE_HOUR);
      await expect(placeOf(to)).resolves.toMatchObject({ stepId: null });
    },
    when: "every step is through",
  },
  {
    end: async () => {
      env.FEATURE_FLAGS_ON = ["send-from-huglead"];
    },
    when: "the flag is off",
  },
  {
    end: async () => {
      const { campaignId } = world.campaign;
      const { id: senderId } = world.organization.member;
      await prisma.campaignSequence.update({ where: { campaignId }, data: { senderId } });
    },
    when: "another member sends it",
  },
  {
    end: async () => prisma.campaign.delete({ where: { id: world.campaign.campaignId } }),
    when: "the campaign is gone",
  },
];

describe("once a sequence is over for a lead, it lets nothing in (integration)", () => {
  it.each(paths.flatMap((path) => endings.map((ending) => ({ ...ending, path, ...path }))))(
    "neither $what when $when",
    async ({ end, path }) => {
      const to = await bringReached(path);
      await end(to);
      await take(path.arrive(to));
      expect(world.clock.jobs.filter(({ type }) => type === "message.received")).toEqual([]);

      await world.clock.deliverDue();
      await expect(isStored(SECRET)).resolves.toBe(false);
    },
  );

  it("nor a LinkedIn message when a member wrote an email by hand", async () => {
    const to = await bringDraftedLead();
    const { steps } = addStep(stepsRightAway("visit"), "email", { wait: waitOf(1) });
    await runSteps(world, steps);
    await byHand.email(to);
    await replyInChat(world, to, SECRET);

    await expectPrivate(to, "contacted");
  });

  it.each(mailPaths)("nor $what when a member wrote on LinkedIn by hand", async (path) => {
    const to = await bringReached(path);
    await byHand.message(to);
    await deliverEvent(world, path.arrive(to));

    await expectPrivate(to, "contacted");
  });

  it.each(paths)("nor $what when it ends before that is written down", async (path) => {
    const to = await bringReached(path);
    await take(path.arrive(to));
    await decide.reject(to);
    await world.clock.deliverDue();

    await expectPrivate(to, "rejected");
  });

  it("but still what answers a text from the same account", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, withDayToAnswer("connect", "message", "email"));
    await passDays(world, 1);
    expect(emailsTo(world, to)).toHaveLength(1);
    await decide.reject(to);
    env.FEATURE_FLAGS_ON = ["send-from-huglead"];
    await replyByEmail(world, to, { body_plain: "By email" });
    await replyInChat(world, to, "On LinkedIn");

    await expect(heardFrom(world, to)).resolves.toEqual(["By email", "On LinkedIn"]);
  });

  it("but still what answers an email in the same mailbox, connected again", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, withDayToAnswer("email"));
    await passDays(world, 4, 6 * time.ONE_HOUR);
    await expect(placeOf(to)).resolves.toMatchObject({ stepId: null });
    world = await reconnect(world, "email");
    await replyByEmail(world, to, { body_plain: "Sorry, I was away" });

    await expect(heardFrom(world, to)).resolves.toEqual(["Sorry, I was away"]);
    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "replied" });
  });
}, 90_000);

describe("only whom a step reached counts (integration)", () => {
  const CFO = "cfo@example.org";

  async function typeIn(to: TextLead, data: object): Promise<void> {
    await prisma.lead.update({ where: { id: to.lead.id }, data });
  }

  it("and not an address that somebody typed in after a visit", async () => {
    const to = await bringTextLead(world);
    const { steps } = addStep(stepsRightAway("visit"), "follow", { wait: waitOf(1) });
    await runSteps(world, addStep(steps, "email", { wait: waitOf(1) }).steps);
    await typeIn(to, { editedEmail: CFO });
    await writeFresh(world, { email: CFO }, { body_plain: SECRET });
    await expectPrivate(to, "ready");

    await passDays(world, 1);
    expect(actsOn(world, to.person)).toEqual(["visit", "follow"]);
    await writeFresh(world, { email: CFO }, { body_plain: SECRET });
    await expectPrivate(to, "ready");

    await passDays(world, 1);
    expect(emailsTo(world, { ...to, email: CFO })).toHaveLength(1);
    await writeFresh(world, { email: CFO });
    await expect(heardFrom(world, to)).resolves.toEqual(["How much is it?"]);
  });

  it("and neither the old nor the new address once a lead has another", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, withDayToAnswer("email", "followup"));
    await typeIn(to, { editedEmail: CFO });
    await writeFresh(world, { email: CFO }, { body_plain: SECRET });
    await writeFresh(world, to, { body_plain: SECRET });

    await expectPrivate(to, "contacted");
  });

  it("and not a profile that somebody typed in after an email", async () => {
    const to = await bringTextLead(world);
    const { steps: emails } = addStep(withDayToAnswer("email"), "email", { wait: waitOf(1) });
    const { steps } = addStep(emails, "visit", { wait: waitOf(1) });
    await runSteps(world, addStep(steps, "email", { wait: waitOf(1) }).steps);
    const olive = world.unipile.linkedin.join("olive");
    await typeIn(to, { editedLinkedinUrl: "https://linkedin.com/in/olive" });
    await leadMessageService.lookAtLinkedin(viewerOf(world, to));
    await replyInChat(world, { person: olive }, SECRET);
    await replyInChat(world, to, SECRET);
    await expectPrivate(to, "contacted");

    await passDays(world, 2);
    expect(emailsTo(world, to)).toHaveLength(2);
    expect(actsOn(world, olive)).toEqual([]);
    await replyInChat(world, { person: olive }, SECRET);
    await expectPrivate(to, "contacted");

    await passDays(world, 3);
    expect(actsOn(world, olive)).toEqual(["visit"]);
    await replyInChat(world, { person: olive }, "Hello");
    await expect(heardFrom(world, to)).resolves.toEqual(["Hello"]);
  });

  it.each(["visit", "message"] as const)("and not by email after only a %s", async (type) => {
    const to = await bringTextLead(world);
    const first = type === "message" ? withDayToAnswer("connect", type) : stepsRightAway(type);
    await runSteps(world, addStep(first, "email", { wait: waitOf(1) }).steps);
    await writeFresh(world, to, { body_plain: SECRET });
    await expectPrivate(to, type === "message" ? "contacted" : "ready");

    await passDays(world, 2);
    expect(emailsTo(world, to)).toHaveLength(1);
  });
}, 90_000);

describe("what has nothing to do with a sequence stays private (integration)", () => {
  async function bringBen(to: TextLead): Promise<Record<SendingAccountKind, string>> {
    const { organization, unipile } = world;
    const roster = { ...organization, member: organization.member };
    const ben = {
      email: await connectAccount(unipile, roster, "email", { name: "ben@example.com" }),
      linkedin: await connectAccount(unipile, roster, "linkedin"),
    };
    await leadMessageService.lookAtLinkedin(viewerOf(world, to, organization.member.id));

    return ben;
  }

  it("when a lead of Ada's sequence writes to Ben, who only opened the lead", async () => {
    const to = await bringTextLead(world);
    const ben = await bringBen(to);
    await runSteps(world, withDayToAnswer("visit", "email", "followup"));
    expect(emailsTo(world, to)).toHaveLength(1);

    const { unipile } = world;
    await deliverEvent(world, unipile.write(ben.linkedin, to.person, SECRET));
    await writeFresh(world, to, { body_plain: SECRET }, ben.email);
    const written = unipile.mailboxes.keepSent(ben.email, to.email);
    await deliverEvent(world, unipile.answer(written, { body_plain: SECRET }));
    await expectPrivate(to, "contacted");

    await passDays(world, 1);
    expect(emailsTo(world, to)).toHaveLength(3);
  });

  it("when Ada wrote by hand, and the lead writes to her or to Ben elsewhere", async () => {
    const to = await bringDraftedLead();
    const ben = await bringBen(to);
    await leadMessageService.lookAtLinkedin(viewerOf(world, to));
    await byHand.email(to);
    await world.clock.pass(time.TEN_MINUTES);

    await replyInChat(world, to, SECRET);
    await deliverEvent(world, world.unipile.write(ben.linkedin, to.person, SECRET));
    await writeFresh(world, to, { body_plain: SECRET });
    await writeFresh(world, to, { body_plain: SECRET }, ben.email);
    await expectPrivate(to, "contacted");
  });

  it("when nothing was done for the lead yet", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, addStep([], "visit", { wait: waitOf(1) }).steps);
    await leadMessageService.lookAtLinkedin(viewerOf(world, to));
    await replyInChat(world, to, SECRET);
    await writeFresh(world, to, { body_plain: SECRET });

    await expectPrivate(to, "ready");
    await passDays(world, 1);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });

  it("when an email arrives in a mailbox that nobody connected", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, withDayToAnswer("email", "followup"));
    await writeFresh(world, to, { body_plain: SECRET }, world.unipile.addAccount("google").id);

    await expectPrivate(to, "contacted");
  });

  it.each(["account", "lead"])("when the %s is gone before it is written down", async (what) => {
    const to = await bringTextLead(world);
    await runSteps(world, stepsRightAway("visit"));
    const { body } = world.unipile.write(world.accountId, to.person, SECRET);
    await unipileWebhookService.take(new TextEncoder().encode(body));
    await (what === "account"
      ? reconnect(world, "linkedin", true)
      : prisma.lead.delete({ where: { id: to.lead.id } }));
    await world.clock.deliverDue();

    await expect(isStored(SECRET)).resolves.toBe(false);
  });

  it("when the lead is gone before their reply to an email is written down", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, withDayToAnswer("email", "followup"));
    const { body } = world.unipile.answer(lastEmailTo(world, to), { body_plain: SECRET });
    await unipileWebhookService.take(new TextEncoder().encode(body));
    await prisma.lead.delete({ where: { id: to.lead.id } });
    await world.clock.deliverDue();

    await expect(isStored(SECRET)).resolves.toBe(false);
  });

  it.each<[string, (to: TextLead) => Partial<ArrivedEmail>]>([
    [
      "answers another email",
      () => ({ headers: [{ name: "References", value: "<lunch@elsewhere.example>" }] }),
    ],
    ["only looks like an answer", () => ({ subject: "AW: Rechnung" })],
    ["was forwarded", () => ({ subject: "Fwd: Contract" })],
    ["goes to a list", () => ({ headers: [{ name: "List-Id", value: "<club.example>" }] })],
    ["was sent to many", () => ({ headers: [{ name: "Precedence", value: "bulk" }] })],
    ["a machine wrote", () => ({ headers: [{ name: "Auto-Submitted", value: "auto-generated" }] })],
    [
      "goes to somebody else, with a copy for the member",
      () => ({
        cc: [{ email: world.unipile.accountOf(world.mailboxId).name }],
        to: [{ email: "olive@example.com" }],
      }),
    ],
    ["two people wrote", ({ email }) => ({ from: [{ email }, { email: "olive@example.com" }] })],
    ["somebody else wrote", () => ({ from: [{ email: "olive@example.com" }] })],
    [
      "was written before",
      () => ({ date: new Date(NOON.getTime() - time.ONE_HOUR).toISOString() }),
    ],
    ["has no date", () => ({ date: null })],
    ["lies among the member's own", () => ({ folders: ["folder_sent"] })],
  ])("when an email from the lead %s", async (_what, change) => {
    const to = await bringTextLead(world);
    await runSteps(world, withDayToAnswer("email", "followup"));
    await writeFresh(world, to, { body_plain: SECRET, ...change(to) });

    await expectPrivate(to, "contacted");
  });
}, 90_000);
