import { type AccountAtUnipile, type SendingAccountKind, SendingAccountStatus } from "@huglead/db";
import type { SequenceDto } from "@huglead/shared/dtos";
import { isSignedOut } from "./sending-view.js";

/** Without an account at all a sequence is paused, which says more than these. */
export function heldChannelsOf(
  channels: readonly SendingAccountKind[],
  senderId: string | null,
  accounts: readonly AccountAtUnipile[],
): Pick<SequenceDto, "signedOut" | "unavailable"> {
  if (senderId === null) {
    return { signedOut: [], unavailable: [] };
  }

  const ofSender = accounts.filter(({ userId }) => userId === senderId);
  const channelsWith = (isHeld: (account: AccountAtUnipile) => boolean) =>
    channels.filter((channel) =>
      ofSender.some((account) => account.kind === channel && isHeld(account)),
    );

  return {
    signedOut: channelsWith(isSignedOut),
    unavailable: channelsWith(
      (account) => !isSignedOut(account) && account.status !== SendingAccountStatus.running,
    ),
  };
}
