import { type LeadMessage, LeadMessageState, repositories } from "@huglead/db";
import type { EngineMessageOf } from "../messages.js";
import { reportFailure } from "../report-failure.js";
import { lookFor, settleByLooking } from "../sending/look-up.js";
import { recordSent, takeBackSent } from "../sending/settle-sent.js";

async function messageOf({
  leadMessageId,
  pressId,
}: Pick<
  EngineMessageOf<"message.look">,
  "leadMessageId" | "pressId"
>): Promise<LeadMessage | null> {
  const message = await repositories.leadMessage.findById(leadMessageId);
  return message?.pressId === pressId ? message : null;
}

export async function lookForMessageJob({
  isLast,
  ...pressed
}: EngineMessageOf<"message.look">): Promise<void> {
  const message = await messageOf(pressed);

  if (message?.state === LeadMessageState.sent && message.recordedAt === null) {
    await recordSent(message);
  } else if (
    message?.state === LeadMessageState.sending ||
    message?.state === LeadMessageState.unconfirmed
  ) {
    await (isLast
      ? settleByLooking(message)
      : reportFailure("lead_message_look", async () => void (await lookFor(message)), {
          leadMessageId: message.id,
        }));
  }
}

export async function messageBouncedJob({
  leadMessageId: id,
  pressId,
}: EngineMessageOf<"message.bounced">): Promise<void> {
  await repositories.leadMessage.markBounced({ id, pressId });
  const message = await messageOf({ leadMessageId: id, pressId });

  if (message !== null && message.recordedAt !== null) {
    await takeBackSent(message);
    await repositories.leadMessage.forgetRecorded(message);
  }
}
