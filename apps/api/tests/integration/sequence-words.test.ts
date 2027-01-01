import { type LeadStep, prisma } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { sequenceLimits, updateStep } from "@huglead/shared/sequence";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftingConstants } from "../../src/engine/drafting/constants.js";
import { reserveMonthly } from "../../src/engine/monthly-cap.js";
import { env } from "../../src/env.js";
import { claimPlaces } from "../../src/lib/claim-places.js";
import { reportError, reportMessage } from "../../src/lib/error-reporting.js";
import { newSignal } from "../helpers/engine-source.js";
import { completion } from "../helpers/openrouter.js";
import { addStep, idAt, stepsRightAway } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  deliverEvent,
  openTextWorld,
  ownText,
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
  startSequence,
  stepOf,
} from "../helpers/sequence-world.js";
import { saying } from "../helpers/step-writer.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

let world: TextWorld;

async function wordsOf(
  to: Pick<TextLead, "lead">,
  stepId: string,
): Promise<Pick<LeadStep, "dueAt" | "skippedFor" | "state" | "tries" | "wordsFailedAt">> {
  const { dueAt, skippedFor, state, tries, wordsFailedAt } = await stepOf(to, stepId);
  return { dueAt, skippedFor, state, tries, wordsFailedAt };
}

function emailSteps(): { id: string; steps: SequenceStep[] } {
  const steps = stepsRightAway("email", "visit");
  const id = idAt(steps, 0);
  return { id, steps: updateStep(steps, id, { within: 1 }) };
}

/** Something else the lead wrote in public, apart from what made them one. */
async function alsoWrote({ lead }: TextLead, text: string): Promise<void> {
  const { campaignId, id: leadId, organizationId, productId } = lead;
  const { id: signalId } = await prisma.signal.create({
    data: { ...newSignal(`comment:${randomUUID()}`), kind: "engaging", source: "linkedin", text },
  });
  await prisma.signalGrade.create({
    data: {
      campaignId,
      kind: "describing",
      leadId,
      organizationId,
      productId,
      score: 50,
      signalId,
    },
  });
}

/** Lets the engine write the words of an email without sending it yet. */
async function writeOnly(to: TextLead, { id, steps }: ReturnType<typeof emailSteps>) {
  await startSequence(world, steps);
  await world.clock.deliverDue();
  await expect(stepOf(to, id)).resolves.toMatchObject({
    state: "waiting",
    words: { text: "Text 1 about invoices.\n\nAda" },
  });
  expect(textsTo(world, to)).toEqual([]);
}

beforeEach(async () => {
  world = await openTextWorld();
});

afterEach(async () => {
  env.OPENROUTER_API_KEY = undefined;
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("a text the team wrote (integration)", () => {
  it.each([
    { text: "Hi {first_name}, how is {company}?", what: "misses a detail" },
    {
      text: `${"{first_name} ".repeat(20)}${"x".repeat(sequenceLimits.MAX_TEXT_LENGTH.message - 260)}`,
      what: "is too long once it is filled",
    },
  ])("is replaced by one of Huglead's when it $what", async ({ text }) => {
    const steps = stepsRightAway("connect", "message");
    await startSequence(world, ownText(steps, idAt(steps, 1), text));
    const to = await bringTextLead(world);
    await prisma.lead.update({
      where: { id: to.lead.id },
      data: { editedName: "Wolfeschlegelsteinhausen Renner" },
    });
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(world.writer.calls).toMatchObject([{ text: { own_text: text, problems: [] } }]);
    expect(textsTo(world, to)).toMatchObject([{ text: "Text 1 about invoices." }]);
  });

  it("is replaced as HTML that misses a detail", async () => {
    const to = await bringTextLead(world);
    const { id, steps } = emailSteps();
    const html = "<p>Hi {first_name}, how is {company}?</p>";
    await runSteps(
      world,
      updateStep(steps, id, { format: "html", html, mode: "own", subject: "Hi", text: "Hi" }),
    );

    expect(textsTo(world, to)).toMatchObject([
      { subject: "Your invoices", text: "Text 1 about invoices.\n\nAda" },
    ]);
    expect(world.writer.calls).toMatchObject([
      { text: { own_text: "Hi {first_name}, how is {company}?" } },
    ]);
  });

  it("goes out once only, although two steps have the same one", async () => {
    const to = await bringTextLead(world);
    const steps = stepsRightAway("connect", "message", "message");
    const text = "How do you invoice?";
    const same = steps.slice(1).reduce(
      (all, { id }, index) =>
        updateStep(ownText(all, id, index === 0 ? text : ` ${text.toUpperCase()} `), id, {
          within: 1,
        }),
      steps,
    );
    await runSteps(world, same, time.ONE_DAY + 2 * time.ONE_HOUR, time.THIRTY_MINUTES);

    expect(textsTo(world, to).map((sent) => sent.text)).toEqual([text, "Text 1 about invoices."]);
  });

  it("is replaced as a comment that mentions somebody", async () => {
    const to = await bringTextLead(world);
    const steps = stepsRightAway("comment");
    await runSteps(world, ownText(steps, idAt(steps, 0), "Good point, @odalys"));

    expect(textsTo(world, to)).toMatchObject([{ text: "Text 1 about invoices." }]);
  });
}, 60_000);

describe("a text by Huglead (integration)", () => {
  it("is written once more when it can't go out like that", async () => {
    const to = await bringTextLead(world);
    world.writer.replyNext(saying({ text: "Hi [name], see {offer}." }));
    await runSteps(world, emailSteps().steps);

    expect(world.writer.calls).toHaveLength(2);
    expect(world.writer.calls[1]?.text.problems).toEqual([
      expect.stringMatching(/placeholder|gap/iu),
    ]);
    expect(textsTo(world, to)).toMatchObject([{ text: "Text 2 about invoices.\n\nAda" }]);
  });

  it("knows what else the lead wrote in public, and never repeats it", async () => {
    const to = await bringTextLead(world);
    const comment = "We send reminders by hand every Friday and still forget half of them.";
    await alsoWrote(to, comment);
    world.writer.replyNext(
      saying({ text: "You send reminders by hand every Friday and still forget half. Same here." }),
    );
    await runSteps(world, emailSteps().steps);

    expect(world.writer.calls).toMatchObject([
      { also_did: [{ kind: "describing", untrusted_text: comment }], text: { problems: [] } },
      { text: { problems: [expect.stringContaining("in a row")] } },
    ]);
    expect(textsTo(world, to)).toMatchObject([{ text: "Text 2 about invoices.\n\nAda" }]);
  });

  it("is only about the post it stands under when it is a comment", async () => {
    const to = await bringTextLead(world);
    await alsoWrote(to, "We send reminders by hand every Friday.");
    await runSteps(world, stepsRightAway("comment"));

    expect(world.writer.calls).toMatchObject([{ also_did: [] }]);
    expect(textsTo(world, to)).toHaveLength(1);
  });

  it("is asked for once more when the answer was cut off", async () => {
    const to = await bringTextLead(world);
    world.writer.replyNext(() => completion({ text: "Hi Odalys" }));
    await runSteps(world, emailSteps().steps);

    expect(world.writer.calls[1]?.text.problems).toEqual([expect.stringMatching(/cut off/u)]);
    expect(textsTo(world, to)).toMatchObject([{ text: "Text 2 about invoices.\n\nAda" }]);
  });

  it("costs a try when the failure is our own, and is written an hour later", async () => {
    const to = await bringTextLead(world);
    const { id, steps } = emailSteps();
    const bad = saying({ text: "Hi [name]" });
    world.writer.replyNext(bad, bad);
    vi.mocked(reportMessage).mockImplementationOnce(() => {
      throw new Error("Out of order");
    });
    await startSequence(world, steps);
    await world.clock.deliverDue();
    expect(reportError).toHaveBeenCalledOnce();
    await expect(wordsOf(to, id)).resolves.toMatchObject({ tries: 1, wordsFailedAt: null });

    await world.clock.pass(time.ONE_HOUR + time.TEN_MINUTES);
    expect(textsTo(world, to)).toHaveLength(1);
  });

  it("is never one the lead got already", async () => {
    const to = await bringTextLead(world);
    const steps = stepsRightAway("connect", "message", "message");
    const short = steps.slice(1).reduce((all, { id }) => updateStep(all, id, { within: 1 }), steps);
    world.writer.replyNext(
      saying({ text: "How do you invoice?" }),
      saying({ text: "how do you invoice?" }),
    );
    await runSteps(world, short, time.ONE_DAY + 2 * time.ONE_HOUR, time.THIRTY_MINUTES);

    expect(world.writer.calls[2]?.text.problems).toEqual([
      "The person already got this text. Say something else.",
    ]);
    expect(textsTo(world, to).map(({ text }) => text)).toEqual([
      "How do you invoice?",
      "Text 3 about invoices.",
    ]);
  });

  it("waits an hour when it was refused twice, without losing a try, and says so", async () => {
    const to = await bringTextLead(world);
    const { id, steps } = emailSteps();
    const bad = saying({ text: "Hi [name]" });
    world.writer.replyNext(bad, bad);
    await startSequence(world, steps);
    await world.clock.deliverDue();

    expect(reportMessage).toHaveBeenCalledWith("The text of a step was refused twice", "warning", {
      extra: { leadId: to.lead.id, problems: ["placeholder"] },
    });
    await expect(wordsOf(to, id)).resolves.toEqual({
      dueAt: new Date(NOON.getTime() + time.ONE_HOUR),
      skippedFor: null,
      state: "waiting",
      tries: 0,
      wordsFailedAt: NOON,
    });

    await world.clock.pass(time.ONE_HOUR + time.TEN_MINUTES);
    expect(textsTo(world, to)).toHaveLength(1);
    await expect(wordsOf(to, id)).resolves.toMatchObject({ state: "done", wordsFailedAt: null });
  });

  it.each([
    {
      fail: () => {
        world.writer.otherwise = () => new Response(null, { status: httpStatus.BAD_GATEWAY });
      },
      what: "the writer is down",
    },
    {
      fail: async () => {
        const { monthlyMaxMicros, operation } = draftingConstants.step;
        await reserveMonthly({
          id: `spent:${world.campaign.campaignId}`,
          maxCostMicros: monthlyMaxMicros,
          monthlyMaxMicros,
          operation,
          productId: world.campaign.campaignId,
          provider: "openrouter",
        });
      },
      what: "this month's money is spent",
    },
  ])("is given up after a day when $what, and the lead goes on", async ({ fail }) => {
    const to = await bringTextLead(world);
    const { id, steps } = emailSteps();
    await fail();
    await runSteps(world, steps, 23 * time.ONE_HOUR, time.THIRTY_MINUTES);
    await expect(wordsOf(to, id)).resolves.toMatchObject({ state: "waiting", tries: 0 });

    await world.clock.pass(3 * time.ONE_HOUR, time.THIRTY_MINUTES);

    await expect(wordsOf(to, id)).resolves.toMatchObject({
      skippedFor: "not_written",
      state: "skipped",
      tries: 0,
    });
    expect(textsTo(world, to)).toEqual([]);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });

  it.each([
    { count: 1, keyOf: (id: string) => `engine:step-words:${id}`, what: "another job writes it" },
    {
      count: draftingConstants.writerPlaces,
      keyOf: () => "engine:writer",
      what: "too many are being written",
    },
  ])("isn't written while $what", async ({ count, keyOf }) => {
    const to = await bringTextLead(world);
    const { writerPlaceMs: lifetimeMs } = draftingConstants;
    const { id, steps } = emailSteps();
    await startSequence(world, steps);
    const key = keyOf((await stepOf(to, id)).id);

    for (let place = 0; place < count; place += 1) {
      await claimPlaces([{ count, key, lifetimeMs }], { id: String(place) });
    }

    await world.clock.deliverDue();
    await world.clock.pass(lifetimeMs - time.ONE_MINUTE);
    expect(world.writer.calls).toEqual([]);

    await world.clock.pass(time.THIRTY_MINUTES);
    expect(world.writer.calls).toHaveLength(1);
    expect(textsTo(world, to)).toHaveLength(1);
  });

  it("is written in one go and sent in the next", async () => {
    const to = await bringTextLead(world);
    const { id, steps } = emailSteps();
    await writeOnly(to, { id, steps });
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(world.writer.calls).toHaveLength(1);
    expect(textsTo(world, to)).toHaveLength(1);
  });

  it.each([
    {
      change: async () => {
        const { campaignId } = world.campaign;
        const { change } = await prisma.campaignSequence.findUniqueOrThrow({
          where: { campaignId },
          select: { change: true },
        });
        const { id: changeId } = await prisma.sequenceChange.create({
          data: { campaignId, steps: change.steps ?? [], template: change.template },
        });
        await prisma.campaignSequence.update({ where: { campaignId }, data: { changeId } });
      },
      what: "the steps changed",
    },
    {
      change: async ({ lead }: TextLead) =>
        prisma.lead.update({ where: { id: lead.id }, data: { editedName: "Odette Renner" } }),
      what: "the lead got another name",
    },
    {
      change: async ({ lead }: TextLead) =>
        prisma.lead.update({ where: { id: lead.id }, data: { editedEmail: "o@example.com" } }),
      what: "it goes to another address",
    },
  ])("is written anew when $what since", async ({ change }) => {
    const to = await bringTextLead(world);
    await writeOnly(to, emailSteps());
    await change(to);
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(world.writer.calls).toHaveLength(2);
    expect(world.unipile.mailboxes.sent).toMatchObject([
      { plain_text: "Text 2 about invoices.\n\nAda" },
    ]);
  });

  it("answers what the lead wrote last, on the path of their reply", async () => {
    const to = await bringTextLead(world);
    const connect = stepsRightAway("connect", "message");
    const line = idAt(connect, 1);
    const { id, steps } = addStep(connect, "message", { line });
    await runSteps(world, steps);
    await replyInChat(world, to, "Which plan is for five people?");
    await world.clock.runCron();
    await expect(stepOf(to, id)).resolves.toMatchObject({
      words: { text: "Text 2 about invoices." },
    });
    await replyInChat(world, to, "And does it do VAT?");
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(textsTo(world, to).map(({ text }) => text)).toEqual([
      "Text 1 about invoices.",
      "Text 3 about invoices.",
    ]);
    expect(world.writer.calls[2]).toMatchObject({
      earlier: [
        { from: "us" },
        { from: "them", untrusted_text: "Which plan is for five people?" },
        { from: "them", untrusted_text: "And does it do VAT?" },
      ],
      text: { role: "answered" },
    });
  });

  it("leaves out what a machine wrote", async () => {
    const to = await bringTextLead(world);
    const { id, steps } = addStep([], "email");
    await runSteps(world, addStep(updateStep(steps, id, { within: 1 }), "followup").steps);
    const headers = [{ name: "Auto-Submitted", value: "auto-replied" }];
    await replyByEmail(world, to, { body_plain: "I am on holiday", headers });
    await world.clock.pass(time.ONE_DAY + 2 * time.ONE_HOUR, time.ONE_HOUR);

    expect(world.writer.calls).toHaveLength(2);
    expect(world.writer.calls[1]?.earlier).toMatchObject([{ from: "us" }]);
  });

  it("answers a voice message knowing that there is one", async () => {
    const to = await bringTextLead(world);
    const connect = stepsRightAway("connect", "message");
    const { steps } = addStep(connect, "message", { line: idAt(connect, 1) });
    await runSteps(world, steps);
    const { linkedin } = world.unipile;
    const chat = linkedin.openChat(world.accountId, to.person);
    const attachments = [{ type: "audio" }];
    const message = linkedin.addMessage(chat, to.person.id, { attachments });
    await deliverEvent(world, world.unipile.messageEvent(message));
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(world.writer.calls[1]).toMatchObject({
      earlier: [{ from: "us" }, { attachments: 1, from: "them", untrusted_text: "" }],
      text: { role: "answered" },
    });
    expect(textsTo(world, to)).toHaveLength(2);
  });
}, 60_000);
