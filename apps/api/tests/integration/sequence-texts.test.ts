import { type LeadStep, prisma, repositories } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { updateStep } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FakePost } from "../helpers/fake-posts.js";
import { leadState } from "../helpers/lead-email.js";
import { seedLinkedinLead } from "../helpers/lead-linkedin.js";
import { connectAccount } from "../helpers/send-world.js";
import { addStep, idAt, stepsRightAway } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  deliverEvent,
  emailsTo,
  openTextWorld,
  ownText,
  runSteps,
  stepMessagesOf,
  type TextLead,
  textsTo,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import { closeSequenceWorld, placeOf, stepOf } from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const OWN_POST_ID = "activity:7300000000000000001";
const OWN_POST = `https://www.linkedin.com/feed/update/urn:li:${OWN_POST_ID}`;

let world: TextWorld;

/** Gives everybody a day to answer. */
function withDayToAnswer(steps: readonly SequenceStep[]): SequenceStep[] {
  return steps.reduce<SequenceStep[]>(
    (all, step) => ("within" in step ? updateStep(all, step.id, { within: 1 }) : all),
    [...steps],
  );
}

async function passDays(days: number): Promise<void> {
  await world.clock.pass(days * time.ONE_DAY + 2 * time.ONE_HOUR, time.THIRTY_MINUTES);
}

async function skipOf(
  to: Pick<TextLead, "lead">,
  steps: readonly SequenceStep[],
  index: number,
): Promise<Pick<LeadStep, "skippedFor" | "state">> {
  const { skippedFor, state } = await stepOf(to, idAt(steps, index));
  return { skippedFor, state };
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

describe("a message (integration)", () => {
  it("is written by Huglead and starts a chat, which the next one goes into", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, withDayToAnswer(stepsRightAway("connect", "message", "message")));

    expect(textsTo(world, to)).toMatchObject([{ text: "Text 1 about invoices.", type: "message" }]);
    await expect(leadState(to.lead.id)).resolves.toEqual({
      sentChannel: "direct",
      sentText: "Text 1 about invoices.",
      status: "contacted",
    });
    const [first] = await stepMessagesOf(to);
    expect(first).toMatchObject({ state: "sent", subject: null });

    await passDays(1);

    expect(textsTo(world, to)).toMatchObject([{}, { text: "Text 2 about invoices." }]);
    const [, second] = await stepMessagesOf(to);
    expect(second?.threadId).toBe(first?.threadId);
    expect(world.writer.calls).toMatchObject([
      { earlier: [], text: { role: "first", type: "message" } },
      {
        earlier: [{ channel: "direct", from: "us", text: "Text 1 about invoices." }],
        text: { role: "idea", type: "message" },
      },
    ]);
  });

  it("is filled with what is known about the lead when the team wrote it", async () => {
    const to = await bringTextLead(world);
    const steps = stepsRightAway("connect", "message");
    await runSteps(
      world,
      ownText(steps, idAt(steps, 1), "Hi {first_name}, {sender_name} here from {company|afar}."),
    );

    expect(textsTo(world, to)).toMatchObject([{ text: "Hi Odalys, Ada Lovelace here from afar." }]);
    expect(world.writer.calls).toEqual([]);
  });

  it("goes to somebody who turns out to be connected by now", async () => {
    const { accountId, clock, unipile } = world;
    const to = await bringTextLead(world, { distance: "SECOND_DEGREE" });
    const steps = withDayToAnswer(stepsRightAway("connect", "message"));
    await runSteps(world, steps);
    unipile.linkedin.relate(accountId, to.person, { distance: "FIRST_DEGREE", request: null });
    await deliverEvent(world, unipile.connect(accountId, to.person));
    await prisma.leadConnection.updateMany({
      where: { leadId: to.lead.id },
      data: { relation: "requested" },
    });
    await clock.pass(time.THIRTY_MINUTES);

    expect(textsTo(world, to)).toMatchObject([{ type: "message" }]);
  });

  it("waits a day when LinkedIn lets no more out", async () => {
    const to = await bringTextLead(world);
    const steps = stepsRightAway("connect", "message");
    world.unipile.linkedin.refuseNext({
      detail: "You have reached the limit for messages.",
      status: httpStatus.FORBIDDEN,
      type: "provider/usage_limit_reached",
    });
    await runSteps(world, steps);
    await expect(stepOf(to, idAt(steps, 1))).resolves.toMatchObject({ state: "waiting", tries: 1 });
    await world.clock.pass(22 * time.ONE_HOUR, time.ONE_HOUR);
    expect(textsTo(world, to)).toEqual([]);

    await world.clock.pass(3 * time.ONE_HOUR, time.THIRTY_MINUTES);
    expect(textsTo(world, to)).toHaveLength(1);
  });

  it.each([
    { knows: true, what: "since the invitation" },
    { knows: false, what: "and Huglead has to ask" },
  ])("is skipped for somebody who isn't connected any more, $what", async ({ knows }) => {
    const { accountId, clock, unipile } = world;
    const to = await bringTextLead(world, { distance: "SECOND_DEGREE" });
    const steps = withDayToAnswer(stepsRightAway("connect", "message", "email"));
    await runSteps(world, steps);
    unipile.linkedin.relate(accountId, to.person, { distance: "FIRST_DEGREE", request: null });
    await deliverEvent(world, unipile.connect(accountId, to.person));
    unipile.linkedin.relate(accountId, to.person, { distance: "SECOND_DEGREE" });

    if (!knows) {
      await prisma.leadConnection.deleteMany({ where: { leadId: to.lead.id } });
    }

    await clock.pass(time.THIRTY_MINUTES);

    await expect(skipOf(to, steps, 1)).resolves.toEqual({
      skippedFor: "not_connected",
      state: "skipped",
    });
    expect(textsTo(world, to)).toMatchObject([{ type: "email" }]);
  });
}, 60_000);

describe("an email and its Follow-up (integration)", () => {
  it("go out signed, as one thread with one subject", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, withDayToAnswer(stepsRightAway("email", "followup")));
    const [email] = emailsTo(world, to);

    expect(email).toMatchObject({
      accountId: world.mailboxId,
      plain_text: "Text 1 about invoices.\n\nAda",
      subject: "Your invoices",
    });
    expect(email).not.toHaveProperty("html");
    await passDays(1);

    expect(emailsTo(world, to)).toMatchObject([
      {},
      {
        plain_text: "Text 2 about invoices.\n\nAda",
        reply_to_provider_id: email?.id,
        subject: "Re: Your invoices",
        thread_id: email?.thread_id,
      },
    ]);
    expect(world.writer.calls).toMatchObject([
      { text: { role: "first", type: "email" } },
      { text: { role: "idea", type: "followup" } },
    ]);
  });

  it("are one thread, too, when Unipile gave the email no id", async () => {
    const { mailboxes } = world.unipile;
    mailboxes.answerSendsWith(() => ({}));
    const to = await bringTextLead(world);
    await runSteps(world, withDayToAnswer(stepsRightAway("email", "followup", "followup")));
    await passDays(2);

    const [email] = emailsTo(world, to);
    const inThread = { reply_to_provider_id: email?.id, thread_id: email?.thread_id };
    expect(emailsTo(world, to)).toMatchObject([{}, inThread, inThread]);
  });

  it("wait an hour when Unipile can't look for an email without an id", async () => {
    const { mailboxes } = world.unipile;
    mailboxes.answerSendsWith(() => ({}));
    const to = await bringTextLead(world);
    const steps = withDayToAnswer(stepsRightAway("email", "followup"));
    await runSteps(world, steps);
    world.unipile.failNextWith({
      status: httpStatus.BAD_GATEWAY,
      type: "provider/unknown_error",
    });
    await world.clock.pass(time.ONE_DAY, time.THIRTY_MINUTES);
    expect(emailsTo(world, to)).toHaveLength(1);
    await expect(stepOf(to, idAt(steps, 1))).resolves.toMatchObject({ state: "waiting", tries: 1 });

    await world.clock.pass(2 * time.ONE_HOUR, time.THIRTY_MINUTES);
    expect(emailsTo(world, to)).toMatchObject([
      {},
      { reply_to_provider_id: emailsTo(world, to)[0]?.id },
    ]);
  });

  it.each(["google", "imap"])(
    "are a Follow-up less when an email without an id isn't found at %s",
    async (provider) => {
      const { mailboxes } = world.unipile;
      mailboxes.answerSendsWith(() => ({}));
      await prisma.sendingAccount.updateMany({ where: { kind: "email" }, data: { provider } });
      const to = await bringTextLead(world);
      const steps = withDayToAnswer(stepsRightAway("email", "followup"));
      await runSteps(world, steps);
      mailboxes.sent.splice(0);
      await passDays(1);

      expect(mailboxes.sent).toEqual([]);
      await expect(skipOf(to, steps, 1)).resolves.toEqual({
        skippedFor: "no_thread",
        state: "skipped",
      });
    },
  );

  it("are HTML with a plain text when the team wrote HTML", async () => {
    const to = await bringTextLead(world);
    await prisma.lead.update({
      where: { id: to.lead.id },
      data: { editedCompany: "Renner & Sons" },
    });
    const { id, steps } = addStep([], "email");
    const html =
      '<p>Hi {first_name},</p><p>how is <a href="https://acme.example">{company}</a>?</p>';
    await runSteps(
      world,
      updateStep(steps, id, {
        format: "html",
        html,
        mode: "own",
        subject: "A question\nfor {company}",
        text: "Hi {first_name}",
      }),
    );

    const [email] = emailsTo(world, to);
    expect(email).toMatchObject({
      plain_text: "Hi Odalys,\n\nhow is Renner & Sons (https://acme.example)?",
      subject: "A question for Renner & Sons",
    });
    expect(email?.html).toContain("Renner&#32;&#38;&#32;Sons</a>?</p>");
    await expect(stepMessagesOf(to)).resolves.toMatchObject([{ html: email?.html }]);
  });

  it("are skipped without an address, and the lead goes on", async () => {
    const to = await bringTextLead(world);
    await prisma.lead.update({ where: { id: to.lead.id }, data: { editedEmail: null } });
    const steps = withDayToAnswer(stepsRightAway("connect", "email", "followup", "message"));
    await runSteps(world, steps);

    for (const index of [1, 2]) {
      await expect(skipOf(to, steps, index)).resolves.toEqual({
        skippedFor: "no_address",
        state: "skipped",
      });
    }

    expect(textsTo(world, to)).toMatchObject([{ type: "message" }]);
  });

  it("are a Follow-up less when there is no email to follow", async () => {
    const to = await bringTextLead(world);
    const steps = withDayToAnswer(stepsRightAway("connect", "email", "followup", "message"));
    world.unipile.mailboxes.refuseNextSend({
      status: httpStatus.UNPROCESSABLE_CONTENT,
      type: "provider/unprocessable_entity",
    });
    await runSteps(world, steps);

    await expect(skipOf(to, steps, 1)).resolves.toEqual({
      skippedFor: "refused",
      state: "skipped",
    });
    await expect(skipOf(to, steps, 2)).resolves.toEqual({
      skippedFor: "no_thread",
      state: "skipped",
    });
    expect(textsTo(world, to)).toMatchObject([{ type: "message" }]);
  });

  it.each([
    {
      change: async () => {
        const { organization, unipile } = world;
        const member = organization.admin;
        await prisma.sendingAccount.updateMany({
          where: { unipileAccountId: world.mailboxId },
          data: { connectedAt: null, removedAt: new Date() },
        });
        await connectAccount(unipile, { ...organization, member }, "email", {
          name: "ada@elsewhere.example",
        });
      },
      what: "the account",
    },
    {
      change: async ({ lead }: TextLead) =>
        prisma.lead.update({
          where: { id: lead.id },
          data: { editedEmail: "elsewhere@example.com" },
        }),
      what: "the address",
    },
  ])("are a Follow-up less when $what changed since", async ({ change }) => {
    const to = await bringTextLead(world);
    const steps = withDayToAnswer(stepsRightAway("email", "followup"));
    await runSteps(world, steps);
    await change(to);
    await passDays(1);

    await expect(skipOf(to, steps, 1)).resolves.toEqual({
      skippedFor: "no_thread",
      state: "skipped",
    });
    expect(world.unipile.mailboxes.sent).toHaveLength(1);
  });
}, 60_000);

describe("a comment (integration)", () => {
  it("goes under the post that made them a lead, says who wrote it, and never twice", async () => {
    const { posts } = world.unipile;
    const to = await bringTextLead(world, { postUrl: OWN_POST });
    const own = posts.publish(OWN_POST_ID, {
      authorId: to.person.id,
      createdAt: "2025-01-01T12:00:00.000Z",
    });
    const steps = stepsRightAway("comment", "comment", "comment");
    await runSteps(
      world,
      steps.reduce(
        (all, { id }, index) =>
          ownText(all, id, `Try number ${String(index)}, {first_name}. Acme does this.`),
        steps,
      ),
    );

    expect(posts.comments).toHaveLength(2);
    expect(posts.comments[0]).toMatchObject({
      postId: own.id,
      text: "Try number 0, Odalys. Acme does this.\n\nDisclosure: Acme is my product.",
    });
    expect(posts.comments[1]?.postId).not.toBe(own.id);
    await expect(skipOf(to, steps, 2)).resolves.toEqual({
      skippedFor: "no_post",
      state: "skipped",
    });
    await expect(leadState(to.lead.id)).resolves.toMatchObject({
      sentChannel: "reply",
      status: "contacted",
    });
  });

  it("is written about that post, with what says that the product is one's own", async () => {
    const { posts } = world.unipile;
    const to = await bringTextLead(world, { postUrl: OWN_POST });
    posts.publish(OWN_POST_ID, { authorId: to.person.id, text: "Invoices again!" });
    await runSteps(world, stepsRightAway("comment"));

    expect(world.writer.calls).toMatchObject([
      { post: { untrusted_text: "Invoices again!" }, text: { role: null, type: "comment" } },
    ]);
    expect(posts.comments).toMatchObject([{ text: "Text 1 about invoices." }]);
  });

  it("by Huglead goes under a post with words, and one of the team's under any", async () => {
    const { posts } = world.unipile;
    const to = await bringTextLead(world, { postUrl: OWN_POST });
    const picture = posts.publish(OWN_POST_ID, { authorId: to.person.id, text: "" });
    await runSteps(world, stepsRightAway("comment"));
    expect(posts.comments).toHaveLength(1);
    expect(posts.comments[0]?.postId).not.toBe(picture.id);
    expect(world.writer.calls).toMatchObject([{ post: { untrusted_text: expect.any(String) } }]);
    expect(world.writer.calls[0]?.post?.untrusted_text).not.toBe("");
  });

  it.each([
    { comments: 1, text: "Nice picture, {first_name}.", what: "goes under a picture" },
    { comments: 0, text: "How is {company}?", what: "is skipped there when a detail is missing" },
  ])("of the team $what", async ({ comments, text }) => {
    const { posts } = world.unipile;
    const to = await seedLinkedinLead(world.unipile, world.organization, { postUrl: OWN_POST });
    posts.publish(OWN_POST_ID, { authorId: to.person.id, text: "" });
    const steps = stepsRightAway("comment");
    await runSteps(world, ownText(steps, idAt(steps, 0), text));

    expect(posts.comments).toHaveLength(comments);
    expect(world.writer.calls).toEqual([]);
    await expect(skipOf(to, steps, 0)).resolves.toMatchObject({
      skippedFor: comments === 0 ? "no_post" : null,
    });
  });

  it("never goes under a post that takes none, isn't theirs, or has no address", async () => {
    const { posts } = world.unipile;
    const to = await seedLinkedinLead(world.unipile, world.organization, { postUrl: OWN_POST });
    posts.publish(OWN_POST_ID, { authorId: "ACoAAsomebody" });
    posts.publish("share:1", { authorId: to.person.id });
    posts.publish("activity:2", { authorId: to.person.id, takesComments: false });
    posts.publish("activity:3", { authorId: to.person.id, isRepost: true });
    const steps = stepsRightAway("comment");
    await runSteps(world, steps);

    expect(posts.comments).toEqual([]);
    await expect(skipOf(to, steps, 0)).resolves.toEqual({
      skippedFor: "no_post",
      state: "skipped",
    });
  });

  it("is skipped for somebody who left LinkedIn", async () => {
    const to = await bringTextLead(world);
    world.unipile.linkedin.leave(to.person);
    const steps = stepsRightAway("comment");
    await runSteps(world, steps);

    await expect(skipOf(to, steps, 0)).resolves.toMatchObject({ skippedFor: "no_profile" });
  });

  it.each([
    { close: (post: FakePost) => world.unipile.posts.remove(post.nativeId), what: "is gone" },
    {
      close: (post: FakePost) => Object.assign(post, { takesComments: false }),
      what: "takes no comments any more",
    },
  ])("is skipped when the post $what at the last moment", async ({ close }) => {
    const { posts } = world.unipile;
    const to = await seedLinkedinLead(world.unipile, world.organization);
    const post = posts.publish(OWN_POST_ID, { authorId: to.person.id });
    const { leadStep } = repositories;
    const claim = leadStep.claim.bind(leadStep);
    vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
      close(post);
      return claim(step);
    });
    const steps = stepsRightAway("comment", "visit");
    await runSteps(world, steps);

    await expect(skipOf(to, steps, 0)).resolves.toEqual({
      skippedFor: "no_post",
      state: "skipped",
    });
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "done" });
    expect(posts.comments).toEqual([]);
  });
}, 60_000);
