import {
  type AccountOwner,
  type PlacesToPlan,
  type PlannableStep,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { sequenceDailyLimits, typesOnChannel } from "@huglead/shared/sequence";
import { isSequenceOn } from "../../lib/feature-flags.js";
import { enqueueTogether } from "../enqueue.js";
import { sequenceConstants } from "./constants.js";
import { planDue } from "./plan-due.js";

async function sendersWithFlag(senderIds: readonly string[]): Promise<ReadonlySet<string>> {
  const answers = await Promise.all(
    [...new Set(senderIds)].map(async (id) => ((await isSequenceOn(id)) ? [id] : [])),
  );

  return new Set(answers.flat());
}

function placesToPlan({ kind }: AccountOwner): PlacesToPlan {
  return Object.fromEntries(
    typesOnChannel(kind).map((type) => {
      const { count, name } = sequenceDailyLimits[type];
      return [type, { count: count * sequenceConstants.plannedDays, name }] as const;
    }),
  );
}

export async function handOutDue(account: AccountOwner): Promise<void> {
  const { leadStep } = repositories;
  const now = new Date();
  const staleBefore = new Date(now.getTime() - sequenceConstants.handedOutForMs);
  const [waiting, taken] = await Promise.all([
    leadStep.listPlannable(account, { now, places: placesToPlan(account), staleBefore }),
    leadStep.listTaken(account, new Date(now.getTime() - sequenceConstants.takenForMs)),
  ]);
  const senders = await sendersWithFlag(waiting.map(({ senderId }) => senderId));
  const isHandedOut = ({ handedOutAt }: PlannableStep) =>
    handedOutAt !== null && handedOutAt > staleBefore;
  const { later, next } = planDue({
    nextRunAt: new Date(now.getTime() + sequenceConstants.runEveryMs),
    now,
    random: Math.random,
    steps: waiting.filter((step) => senders.has(step.senderId) && !isHandedOut(step)),
    taken: [...taken, ...waiting.filter(isHandedOut).map(({ dueAt: at, type }) => ({ at, type }))],
  });
  await leadStep.plan(later, staleBefore);
  const handedOut = new Set(await leadStep.handOut(next, { handedOutAt: now, staleBefore }));

  await enqueueTogether(
    next
      .filter(({ id }) => handedOut.has(id))
      .map(({ dueAt, id }) => ({
        body: { type: "sequence.step", leadStepId: id },
        delaySeconds: Math.ceil((dueAt.getTime() - now.getTime()) / time.ONE_SECOND),
      })),
  );
}
