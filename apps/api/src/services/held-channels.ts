import { type AccountAtUnipile, type SendingAccountKind, SendingAccountStatus } from "@huglead/db";
import type { SequenceDto } from "@huglead/shared/dtos";
import { isSignedOut } from "./sending-view.js";

export function heldChannelsOf(
  channels: readonly SendingAccountKind[],
  senderId: string | null,
  accounts: readonly AccountAtUnipile[],
): Pick<SequenceDto, "signedOut" | "unavailable"> {
  if (senderId === null) {
    return { signedOut: [], unavailable: [] };
  }

  const signedIn = accounts.filter(
    (account) => account.userId === senderId && !isSignedOut(account),
  );
  const down = signedIn.filter(({ status }) => status !== SendingAccountStatus.running);

  return {
    signedOut: channels.filter((channel) => !signedIn.some(({ kind }) => kind === channel)),
    unavailable: channels.filter((channel) => down.some(({ kind }) => kind === channel)),
  };
}
