import { prisma, repositories, type SendingAccountKind } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { SequenceStep, SequenceStepType } from "@huglead/shared/dtos";
import { updateStep } from "@huglead/shared/sequence";
import { expect } from "vitest";
import { runSequences } from "../../src/engine/sequences/run-sequences.js";
import { leadMessageService } from "../../src/services/index.js";
import type { ArrivedEmail } from "./fake-mailboxes.js";
import type { Person, UnipileEvent } from "./fake-unipile.js";
import { leadState } from "./lead-email.js";
import { connectAccount } from "./send-world.js";
import { stepsRightAway } from "./sequence-steps.js";
import { deliverEvent, type TextLead, type TextWorld } from "./sequence-texts.js";
import { everyStoredWord } from "./stored-words.js";

export const SECRET = "a-private-word";

const { sendingAccount } = repositories;

export function withDayToAnswer(...types: SequenceStepType[]): SequenceStep[] {
  const steps = stepsRightAway(...types);
  return steps.reduce(
    (all, step) => ("within" in step ? updateStep(all, step.id, { within: 1 }) : all),
    steps,
  );
}

export async function passDays(
  { clock }: TextWorld,
  days: number,
  every: number = time.ONE_HOUR,
): Promise<void> {
  await clock.pass(days * time.ONE_DAY + 2 * time.ONE_HOUR, every);
}

export function viewerOf(
  { campaign }: TextWorld,
  { lead }: Pick<TextLead, "lead">,
  userId: string = campaign.userId,
) {
  return { leadId: lead.id, organizationId: lead.organizationId, userId };
}

export async function heardFrom(world: TextWorld, to: TextLead): Promise<string[]> {
  const { messages } = await leadMessageService.conversation(viewerOf(world, to));
  return messages.filter(({ direction }) => direction === "incoming").map(({ text }) => text);
}

export function freshEmail(
  { mailboxId: ownMailboxId, unipile }: TextWorld,
  { email }: Pick<TextLead, "email">,
  change: Partial<ArrivedEmail> = {},
  mailboxId = ownMailboxId,
): UnipileEvent {
  const fresh = { body_plain: "How much is it?", from: [{ email }], subject: "Your tool" };
  return unipile.arrive(mailboxId, { ...fresh, ...change });
}

export async function writeFresh(...email: Parameters<typeof freshEmail>): Promise<void> {
  await deliverEvent(email[0], freshEmail(...email));
}

export async function reconnect(
  world: TextWorld,
  kind: SendingAccountKind,
  isOldOneGone = false,
  another?: Person,
): Promise<TextWorld> {
  const { organization, unipile } = world;
  const { admin: member, organizationId } = organization;
  const before = kind === "email" ? world.mailboxId : world.accountId;
  const { name, user_id } = unipile.accountOf(before);
  await sendingAccount.release({ kind, organizationId, userId: member.id }, new Date());
  await sendingAccount.forgetAccount(before, new Date());

  if (isOldOneGone) {
    await sendingAccount.deleteAttemptsWithoutAccount(new Date(Date.now() + time.ONE_SECOND));
  }

  const person = another ?? { name, user_id };
  const id = await connectAccount(unipile, { ...organization, member }, kind, person);
  unipile.moveTo(id, before);

  return { ...world, [kind === "email" ? "mailboxId" : "accountId"]: id };
}

export async function letInForLater({ lead: { id: leadId } }: Pick<TextLead, "lead">) {
  await runSequences();
  const at = new Date(Date.now() + 5 * time.ONE_DAY);
  await prisma.leadStep.updateMany({
    where: { leadId },
    data: { dueAt: at, handedOutAt: null, waitsUntil: at },
  });
}

export async function isStored(word: string): Promise<boolean> {
  return (await everyStoredWord()).includes(word);
}

export async function expectPrivate(to: TextLead, status: string): Promise<void> {
  await expect(isStored(SECRET)).resolves.toBe(false);
  await expect(leadState(to.lead.id)).resolves.toMatchObject({ status });
}
