import type { MessageSendRequest } from "@cloudflare/workers-types";
import { bindings } from "../bindings.js";
import type { EngineMessage } from "./messages.js";

export const MAX_MESSAGES_PER_BATCH = 100;
const MAX_BYTES_PER_BATCH = 256_000;
const QUEUE_BYTES_PER_MESSAGE = 100;
const encoder = new TextEncoder();

interface SendOptions {
  delaySeconds?: number;
}

export async function enqueue(message: EngineMessage, options?: SendOptions): Promise<void> {
  await bindings.JOBS.send(message, options);
}

export async function enqueueTogether(
  messages: ReadonlyArray<MessageSendRequest<EngineMessage>>,
): Promise<void> {
  if (messages.length > 0) {
    await bindings.JOBS.sendBatch(messages);
  }
}

function batchesOf(messages: readonly EngineMessage[]): EngineMessage[][] {
  const batches: EngineMessage[][] = [];
  let batchBytes = 0;

  for (const message of messages) {
    const bytes = encoder.encode(JSON.stringify(message)).byteLength + QUEUE_BYTES_PER_MESSAGE;
    const batch = batches.at(-1);

    if (
      batch === undefined ||
      batch.length === MAX_MESSAGES_PER_BATCH ||
      batchBytes + bytes > MAX_BYTES_PER_BATCH
    ) {
      batches.push([message]);
      batchBytes = bytes;
    } else {
      batch.push(message);
      batchBytes += bytes;
    }
  }

  return batches;
}

export async function enqueueAll(
  messages: readonly EngineMessage[],
  options?: SendOptions,
): Promise<void> {
  for (const batch of batchesOf(messages)) {
    await enqueueTogether(batch.map((body) => ({ ...options, body })));
  }
}
