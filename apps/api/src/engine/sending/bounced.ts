import { type LeadMessage, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { isSameAddress, messageIdForms } from "./mail-identity.js";

const BOUNCES_WITHIN_MS = time.ONE_WEEK;

interface Bounce {
  addresses: readonly string[];
  messageId: string;
  unipileAccountId: string;
}

export async function bouncedMessageOf({
  addresses,
  messageId,
  unipileAccountId,
}: Bounce): Promise<LeadMessage | null> {
  const account = await repositories.sendingAccount.findByUnipileAccountId(unipileAccountId);

  if (account === null || account.organizationId === null) {
    return null;
  }

  const { connectedAt, id, organizationId, providerUserId } = account;
  const candidates = await repositories.leadMessage.listBounceable({
    account: { id, providerUserId: connectedAt === null ? null : providerUserId },
    messageIds: messageIdForms(messageId),
    organizationId,
    withoutIdSince: new Date(Date.now() - BOUNCES_WITHIN_MS),
  });

  return (
    candidates.find((message) => message.messageId !== null) ??
    candidates.find(({ sendTo }) => addresses.some((address) => isSameAddress(address, sendTo))) ??
    null
  );
}
