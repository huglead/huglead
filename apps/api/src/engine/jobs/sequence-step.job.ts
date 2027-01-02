import type { EngineMessageOf } from "../messages.js";
import { runStep } from "../sequences/run-step.js";

export async function sequenceStepJob({
  leadStepId,
}: EngineMessageOf<"sequence.step">): Promise<void> {
  await runStep(leadStepId);
}
