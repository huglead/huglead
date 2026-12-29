import { limits } from "@huglead/shared/constants";
import type { LeadConversationMessageDto } from "@huglead/shared/dtos";

export const sendingLines = {
  checking: "Checking whether it was sent…",
  notFound: "We couldn't find it in your sent mail. Check there before you send it again.",
  signedOut: "Your mailbox is signed out.",
  unavailable: "Sending isn't available right now.",
  unchecked: "We couldn't check your sent mail.",
};

export const sendingFailures: Readonly<
  Record<NonNullable<LeadConversationMessageDto["failure"]>, string>
> = {
  came_back: "This email came back.",
  limit_reached: `You've sent ${String(limits.MAX_FIRST_EMAILS_PER_DAY)} emails in the last 24 hours. Try again later.`,
  refused: "Your mail provider refused this email.",
  unavailable: sendingLines.unavailable,
  wrong_address: "This address doesn't work.",
};
