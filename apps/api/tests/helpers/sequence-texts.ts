import { type LeadMessage, prisma, repositories } from "@huglead/db";
import { errors, time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { updateStep } from "@huglead/shared/sequence";
import { HTTPException } from "hono/http-exception";
import { randomUUID } from "node:crypto";
import { unipileWebhookService } from "../../src/services/index.js";
import type { EngineClockOptions } from "./engine-clock.js";
import type { FakeEmail } from "./fake-mailboxes.js";
import type { UnipileEvent } from "./fake-unipile.js";
import type { LinkedinLead } from "./lead-linkedin.js";
import { connectAccount } from "./send-world.js";
import {
  bringLead,
  openSequenceWorld,
  type SequenceWorld,
  startSequence,
} from "./sequence-world.js";
import { StepWriter } from "./step-writer.js";

export const textTypes = ["message", "comment", "email", "followup"] as const;

export type TextType = (typeof textTypes)[number];

/** A sequence world whose sender has a mailbox too, and somebody who writes the words. */
export interface TextWorld extends SequenceWorld {
  mailboxId: string;
  writer: StepWriter;
}

export interface TextLead extends LinkedinLead {
  email: string;
}

export interface SentText {
  at: number;
  subject: string | null;
  text: string;
  type: "comment" | "email" | "message";
}

export async function openTextWorld(options?: EngineClockOptions): Promise<TextWorld> {
  const world = await openSequenceWorld(options);
  const { organization, unipile } = world;
  const { admin: member } = organization;
  await prisma.user.update({ where: { id: member.id }, data: { name: "Ada Lovelace" } });
  const mailboxId = await connectAccount(unipile, { ...organization, member }, "email");

  return { ...world, mailboxId, writer: new StepWriter() };
}

/** Somebody who is connected with the sender, with an email address and a post of their own. */
export async function bringTextLead(
  world: Pick<SequenceWorld, "organization" | "unipile">,
  change: Parameters<typeof bringLead>[1] = {},
): Promise<TextLead> {
  const to = await bringLead(world, { distance: "FIRST_DEGREE", ...change });
  const email = `odalys-${randomUUID()}@example.com`;
  await prisma.lead.update({ where: { id: to.lead.id }, data: { editedEmail: email } });

  return { ...to, email };
}

export function ownText(
  steps: readonly SequenceStep[],
  id: string,
  text: string,
  more: { subject?: string } = {},
): SequenceStep[] {
  return updateStep(steps, id, { mode: "own", text, ...more });
}

/** Starts the steps and lets the engine work for a while. */
export async function runSteps(
  world: TextWorld,
  steps: readonly SequenceStep[],
  ms: number = time.THIRTY_MINUTES,
  every?: number,
): Promise<void> {
  await startSequence(world, steps);
  await world.clock.deliverDue();
  await world.clock.pass(ms, every);
}

export function emailsTo({ unipile }: TextWorld, { email }: TextLead): FakeEmail[] {
  return unipile.mailboxes.sentTo(email);
}

export function lastEmailTo(world: TextWorld, to: TextLead): FakeEmail {
  const last = emailsTo(world, to).at(-1);

  if (last === undefined) {
    throw new Error("No email was sent yet");
  }

  return last;
}

/** Everything the sequence wrote to somebody, in the order they got it. */
export function textsTo(world: TextWorld, to: TextLead): SentText[] {
  const { linkedin, posts } = world.unipile;

  return [
    ...linkedin.messagesTo(to.person).map(({ text, timestamp }) => ({
      at: Date.parse(timestamp),
      subject: null,
      text,
      type: "message" as const,
    })),
    ...posts.comments
      .filter(
        ({ authorId, postId }) =>
          authorId !== to.person.id && posts.authorOf(postId) === to.person.id,
      )
      .map(({ createdAt, text }) => ({
        at: Date.parse(createdAt),
        subject: null,
        text,
        type: "comment" as const,
      })),
    ...emailsTo(world, to).map(({ date, plain_text: text = "", subject = null }) => ({
      at: Date.parse(date),
      subject,
      text,
      type: "email" as const,
    })),
  ].toSorted((one, other) => one.at - other.at);
}

export async function deliverEvent({ clock }: TextWorld, { body }: UnipileEvent): Promise<void> {
  await unipileWebhookService.take(new TextEncoder().encode(body));
  await clock.deliverDue();
}

export async function replyInChat(
  world: TextWorld,
  { person }: Pick<TextLead, "person">,
  text = "Sounds good",
): Promise<void> {
  await deliverEvent(world, world.unipile.write(world.accountId, person, text));
}

export async function replyByEmail(
  world: TextWorld,
  to: TextLead,
  change: Parameters<TextWorld["unipile"]["answer"]>[1] = {},
): Promise<void> {
  const event = world.unipile.answer(lastEmailTo(world, to), {
    body_plain: "Sounds good",
    ...change,
  });
  await deliverEvent(world, event);
}

/** Writes by hand, which is refused while a sequence sends to the same lead. */
export async function unlessSequenceSends(write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (err) {
    if (!(err instanceof HTTPException && err.message === errors.SEQUENCE_SENDING)) {
      throw err;
    }
  }
}

export async function stepMessagesOf({ lead }: Pick<TextLead, "lead">): Promise<LeadMessage[]> {
  const messages = await repositories.leadMessage.listByLead({
    leadId: lead.id,
    organizationId: lead.organizationId,
  });

  return messages.filter(({ kind }) => kind === "step");
}
