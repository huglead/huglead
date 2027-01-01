import type { LeadStepSkip, SequenceEventDto, SequenceStepType } from "@huglead/shared/dtos";

type PlainEvent = Exclude<SequenceEventDto["kind"], "done" | "skipped">;

const EVENT_TEXTS: Readonly<Record<PlainEvent, string>> = {
  accepted: "Accepted the invitation",
  bounced: "The email came back",
  declined: "Didn't accept",
  finished: "Finished",
  known: "Already connected",
  replied: "Replied",
  stopped: "Stopped",
};

const DONE_TEXTS: Readonly<Record<SequenceStepType, string>> = {
  comment: "Commented",
  connect: "Sent an invitation",
  email: "Sent an email",
  follow: "Followed",
  followup: "Sent a follow-up",
  like: "Liked a post",
  message: "Sent a message",
  visit: "Visited the profile",
  withdraw: "Withdrew the invitation",
};

const AGAIN_TEXTS: Readonly<Partial<Record<SequenceStepType, string>>> = {
  comment: "Commented on another post",
  like: "Liked another post",
};

const SKIPPED_TEXTS: Readonly<Record<SequenceStepType, string>> = {
  comment: "Skipped the comment",
  connect: "Skipped the invitation",
  email: "Skipped the email",
  follow: "Skipped the follow",
  followup: "Skipped the follow-up",
  like: "Skipped the like",
  message: "Skipped the message",
  visit: "Skipped the visit",
  withdraw: "Skipped the withdrawal",
};

const SKIP_REASONS: Readonly<Record<LeadStepSkip, string>> = {
  came_back: "the email came back",
  connected: "already connected",
  no_address: "no address",
  no_invitation: "no open invitation",
  no_post: "no post",
  no_profile: "no LinkedIn profile",
  no_thread: "no email to follow",
  not_connected: "not connected",
  not_invitable: "couldn't be invited",
  not_sent: "couldn't be sent",
  not_written: "couldn't be written",
  refused: "it was refused",
  unavailable: "it didn't work",
};

/** Every like and every comment goes to another post. */
export function eventText(event: SequenceEventDto, earlier: readonly SequenceEventDto[]): string {
  switch (event.kind) {
    case "done": {
      const { type } = event;
      const isAgain = earlier.some((other) => other.kind === "done" && other.type === type);
      return (isAgain ? AGAIN_TEXTS[type] : undefined) ?? DONE_TEXTS[type];
    }
    case "skipped":
      return `${SKIPPED_TEXTS[event.type]}, ${SKIP_REASONS[event.reason]}`;
    default:
      return EVENT_TEXTS[event.kind];
  }
}
