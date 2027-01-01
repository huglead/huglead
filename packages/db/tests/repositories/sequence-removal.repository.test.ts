import type { LeadStep, Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type PersonInSequences,
  SequenceRemovalRepository,
} from "../../src/repositories/sequence-removal.repository.js";
import { seedPerson } from "../helpers/d1-fixtures.js";
import {
  minutesFromNow,
  NOW,
  seedAtStep,
  seedMessageTo,
  seedReady,
  seedRunning,
} from "../helpers/running-sequence.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";
import { EMAIL_WITH_MESSAGE, VISIT } from "../helpers/sequence-fixtures.js";

const d1 = useScratchPrisma();

const LINK = "https://linkedin.com/in/robin";
const EMAIL = "robin@orbit.example";
const MEMBER_ID = "ACoAArobin";
const TYPED_EMAIL = " <Robin@Orbit.example>";
const ROBIN: PersonInSequences = { emails: [EMAIL], links: [LINK], memberIds: [MEMBER_ID] };

const SAM_LINK = "https://linkedin.com/in/sam";

type LeadData = Prisma.LeadUncheckedUpdateInput;
type MessageData = Partial<Prisma.LeadMessageUncheckedCreateInput>;
type StepData = Partial<Prisma.LeadStepUncheckedCreateInput>;

function removal(): SequenceRemovalRepository {
  return new SequenceRemovalRepository(d1.client);
}

function wordsTo(target: string): Prisma.InputJsonObject {
  return {
    changeId: "change",
    lastReplyId: null,
    reader: "{}",
    subject: null,
    target,
    text: "Hi Robin",
  };
}

async function seedWith(
  leadId: string,
  { lead, message, step }: { lead?: LeadData; message?: MessageData; step?: StepData },
): Promise<void> {
  await seedAtStep(d1.client, leadId, step);

  if (lead !== undefined) {
    await d1.client.lead.update({ data: lead, where: { id: leadId } });
  }

  if (message !== undefined) {
    await seedMessageTo(d1.client, leadId, message);
  }
}

beforeEach(async () => {
  await seedRunning(d1.client, "1");
});

describe("the leads that a person is taken off", () => {
  it.each<[string, { lead?: LeadData; message?: MessageData; step?: StepData }]>([
    ["a step that reached their profile", { step: { personAddress: LINK, state: "done" } }],
    ["a step that knew their profile", { step: { knownProfileAddress: LINK, state: "done" } }],
    ["a step that knew their mailbox", { step: { knownEmailAddress: EMAIL, state: "done" } }],
    ["a step that reached their member ID", { step: { personId: MEMBER_ID, state: "done" } }],
    ["a step that reached their mailbox", { step: { emailAddress: EMAIL, state: "doing" } }],
    ["words for a message to them", { step: { words: wordsTo(LINK) } }],
    ["words for an email to them", { step: { words: wordsTo("Robin@Orbit.example") } }],
    ["a message to their profile", { message: { sendTo: LINK } }],
    ["a message to their member ID", { message: { personId: MEMBER_ID } }],
    ["an email to them", { message: { channel: "email", sendTo: TYPED_EMAIL } }],
    [
      "an email from them",
      { message: { channel: "email", direction: "incoming", kind: "answer", sentFrom: EMAIL } },
    ],
    ["their typed email address", { lead: { editedEmail: TYPED_EMAIL } }],
    ["their typed profile", { lead: { editedLinkedinUrl: LINK } }],
  ])("have %s", async (_what, data) => {
    await seedWith("theirs", data);
    await seedWith("other", {
      lead: { editedEmail: "sam@orbit.example", editedLinkedinUrl: SAM_LINK },
      message: { personId: "ACoAAsam", sendTo: SAM_LINK, sentFrom: EMAIL },
      step: { emailAddress: "sam@orbit.example", personAddress: SAM_LINK, words: wordsTo("post") },
    });

    await expect(removal().listLeads(ROBIN)).resolves.toEqual(["theirs"]);
  });

  it("have their stored person, and came into a sequence", async () => {
    await seedPerson(d1.client, "found", { email: "Robin@Orbit.example" });
    await seedPerson(d1.client, "contact", { linkedinUrl: LINK });
    await seedWith("by_person", { lead: { personId: "found" } });
    await seedWith("by_contact", { lead: { contactPersonId: "contact" } });
    await seedReady(d1.client, "outside", { editedEmail: EMAIL });

    const leads = await removal().listLeads(ROBIN);
    expect(leads.toSorted()).toEqual(["by_contact", "by_person"]);
  });
});

describe("taking a person out of sequences", () => {
  it("ends it for good wherever the lead is, and for nobody else", async () => {
    const [ended, later] = [minutesFromNow(-5), minutesFromNow(5)];
    await seedAtStep(d1.client, "running");
    await seedAtStep(d1.client, "other");
    await seedAtStep(d1.client, "finished");
    await d1.client.sequenceLead.update({
      data: { endedAt: ended, endLine: "root", outcome: "quiet", stepId: null },
      where: { leadId: "finished" },
    });
    await seedAtStep(d1.client, "pressed");
    await d1.client.sequenceLead.update({
      data: {
        canUndoUntil: later,
        endedAt: ended,
        outcome: "stopped",
        stepId: null,
        stoppedStepId: VISIT.id,
      },
      where: { leadId: "pressed" },
    });

    await removal().stop(["running", "finished", "pressed"], NOW);

    const stopped = {
      campaignId: "p_1",
      canUndoUntil: null,
      endLine: null,
      enteredAt: NOW,
      outcome: "stopped",
      stepId: null,
    };
    await expect(d1.client.sequenceLead.findMany({ orderBy: { leadId: "asc" } })).resolves.toEqual([
      { ...stopped, endedAt: ended, leadId: "finished", stoppedStepId: null },
      {
        ...stopped,
        endedAt: null,
        leadId: "other",
        outcome: null,
        stepId: VISIT.id,
        stoppedStepId: null,
      },
      { ...stopped, endedAt: ended, leadId: "pressed", stoppedStepId: VISIT.id },
      { ...stopped, endedAt: NOW, leadId: "running", stoppedStepId: VISIT.id },
    ]);
  });

  it("forgets what was sent to them, and no other text", async () => {
    const text = "Hi Robin";
    const sent = { lead: { sentText: text }, message: { kind: "step", text } } as const;
    const comment = { channel: "reply", sendTo: "https://linkedin.com/posts/1" } as const;
    await seedWith("messaged", {
      lead: { ...sent.lead, sentChannel: "direct" },
      message: { ...sent.message, sendTo: LINK },
    });
    await seedWith("commented", {
      lead: { ...sent.lead, sentChannel: "reply" },
      message: { ...sent.message, ...comment, leadStepId: "s_commented" },
      step: { personId: MEMBER_ID, state: "done" },
    });
    await seedWith("handed_over", {
      lead: { sentChannel: "direct", sentText: "Hi Sam" },
      message: { ...sent.message, sendTo: LINK },
    });
    await seedWith("sam_commented", {
      lead: { ...sent.lead, sentChannel: "reply" },
      message: { ...sent.message, ...comment, leadStepId: "s_sam_commented" },
      step: { personAddress: SAM_LINK, state: "done" },
    });
    const leadIds = ["messaged", "commented", "handed_over", "sam_commented"];

    await removal().forgetSentTexts(ROBIN, leadIds);
    await removal().deleteComments(ROBIN, leadIds);

    await expect(
      d1.client.lead.findMany({
        orderBy: { id: "asc" },
        select: { id: true, sentChannel: true, sentText: true },
      }),
    ).resolves.toEqual([
      { id: "commented", sentChannel: null, sentText: null },
      { id: "handed_over", sentChannel: "direct", sentText: "Hi Sam" },
      { id: "messaged", sentChannel: null, sentText: null },
      { id: "sam_commented", sentChannel: "reply", sentText: text },
    ]);
    await expect(
      d1.client.leadMessage.findMany({ orderBy: { leadId: "asc" }, select: { leadId: true } }),
    ).resolves.toEqual([
      { leadId: "handed_over" },
      { leadId: "messaged" },
      { leadId: "sam_commented" },
    ]);
  });

  it("keeps nothing in a step that says who it reached or what they did", async () => {
    const kept = {
      arrivedAt: NOW,
      campaignId: "p_1",
      claimedAt: NOW,
      doneAt: NOW,
      dueAt: NOW,
      handedOutAt: NOW,
      heldSince: null,
      isNoteRefused: true,
      leadId: "handed_over",
      leftAt: NOW,
      senderId: "u_1",
      skippedFor: null,
      state: "done",
      tries: 2,
      type: "email",
      waitsUntil: NOW,
      wordsFailedAt: NOW,
    } as const;
    const toSam = {
      answer: "expired",
      answerBy: NOW,
      answerDays: 3,
      answeredAt: NOW,
      emailAddress: "sam@orbit.example",
      knownEmailAddress: "sam@orbit.example",
      knownProfileAddress: SAM_LINK,
      personAddress: SAM_LINK,
      personId: "ACoAAsam",
      postId: "post_sam",
    } as const;
    const wait = { kind: "now", max: 2, min: 1, n: 1, unit: "days" } as const;
    await seedAtStep(d1.client, "handed_over", {
      ...kept,
      answer: "replied",
      answerBy: NOW,
      answerDays: 3,
      answeredAt: NOW,
      emailAddress: EMAIL,
      id: "to_robin",
      knownEmailAddress: EMAIL,
      knownProfileAddress: LINK,
      personAddress: LINK,
      personId: MEMBER_ID,
      postId: "post_robin",
      wait,
      words: wordsTo(EMAIL),
    });
    await d1.client.leadStep.createMany({
      data: [
        {
          ...kept,
          ...toSam,
          id: "to_sam",
          stepId: EMAIL_WITH_MESSAGE.id,
          wait,
          words: wordsTo("post"),
        },
        {
          arrivedAt: NOW,
          campaignId: "p_1",
          dueAt: NOW,
          id: "waiting",
          leadId: "handed_over",
          stepId: "0b0ad7ff-3c0f-4b7a-9f0e-0a4a3a3f1c03",
          type: "message",
          waitsUntil: NOW,
          words: wordsTo(SAM_LINK),
        },
      ],
    });
    await seedAtStep(d1.client, "other", { words: wordsTo(SAM_LINK) });
    const other = await d1.client.leadStep.findUniqueOrThrow({ where: { id: "s_other" } });

    await removal().forgetSteps(ROBIN, ["handed_over"]);

    const forgotten: LeadStep = {
      ...kept,
      answer: null,
      answerBy: null,
      answerDays: null,
      answeredAt: null,
      emailAddress: null,
      id: "to_robin",
      knownEmailAddress: null,
      knownProfileAddress: null,
      personAddress: null,
      personId: null,
      postId: null,
      stepId: VISIT.id,
      wait,
      words: null,
    };
    await expect(d1.client.leadStep.findMany({ orderBy: { id: "asc" } })).resolves.toEqual([
      other,
      forgotten,
      { ...kept, ...toSam, id: "to_sam", stepId: EMAIL_WITH_MESSAGE.id, wait, words: null },
    ]);
  });
});
