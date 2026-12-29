import { type LeadMessage, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";

const BOUNCES_WITHIN_MS = time.ONE_WEEK;

interface Bounce {
  addresses: readonly string[];
  messageId: string;
  unipileAccountId: string;
}

function comparable(value: string): string {
  return value
    .trim()
    .replace(/^<(?<id>.*)>$/u, "$<id>")
    .toLowerCase();
}

export async function bouncedMessageOf({
  addresses,
  messageId,
  unipileAccountId,
}: Bounce): Promise<LeadMessage | null> {
  const bareId = messageId.trim().replaceAll(/^<|>$/gu, "");
  const candidates = await repositories.leadMessage.listBounceable({
    messageIds: [bareId, `<${bareId}>`],
    unipileAccountId,
    withoutIdSince: new Date(Date.now() - BOUNCES_WITHIN_MS),
  });
  const refused = new Set(addresses.map(comparable));

  return (
    candidates.find((message) => message.messageId !== null) ??
    candidates.find(({ sendTo }) => refused.has(comparable(sendTo))) ??
    null
  );
}
