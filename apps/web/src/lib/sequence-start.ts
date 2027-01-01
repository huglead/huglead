import { errors, time } from "@huglead/shared/constants";
import type {
  SendingAccountKind,
  SendingAccountState,
  SendingDto,
  SequenceStatus,
  SequenceStep,
} from "@huglead/shared/dtos";
import {
  sequenceDailyLimits,
  sequenceStepDefinitions,
  waitMs,
  walkSequence,
} from "@huglead/shared/sequence";
import type { SequenceVersionBody, StartSequenceBody } from "@huglead/shared/validators";
import { ApiError } from "./api-response";
import { campaignErrorText } from "./campaigns";
import { firstNameOf } from "./lead-conversation";
import { sendingAccountNames } from "./sending";
import { type HeldChannels, OUTDATED_TEXT, STARTED_TEXT } from "./sequences";

export type SequenceRun =
  | { kind: "edit" }
  | { kind: "switch"; status: Exclude<SequenceStatus, "draft"> }
  | (SequenceVersionBody & { kind: "done" })
  | (StartSequenceBody & { kind: "start" });

const SENDER_ERRORS: readonly string[] = [
  errors.SEQUENCE_ACCOUNTS_NEEDED,
  errors.SEQUENCE_OTHER_SENDER,
];

const RUN_ERRORS: ReadonlyMap<string, string> = new Map([
  [errors.SEQUENCE_ACCOUNTS_NEEDED, "Sign in to your accounts first."],
  [errors.SEQUENCE_CHANGED, OUTDATED_TEXT],
  [errors.SEQUENCE_EDITING, "Somebody is editing the steps."],
  [errors.SEQUENCE_HAS_PROBLEMS, "There's something to fix first."],
  [errors.SEQUENCE_NOT_STARTED, "It isn't started yet."],
  [errors.SEQUENCE_OTHER_SENDER, "It sends from somebody else's accounts."],
  [errors.SEQUENCE_STARTED, STARTED_TEXT],
]);

const HELD_AS: Readonly<Record<SendingAccountState, keyof HeldChannels | null>> = {
  connected: null,
  connecting: "signedOut",
  not_connected: "signedOut",
  signed_out: "signedOut",
  unavailable: "unavailable",
  unreachable: "unavailable",
};

function counted(count: number, one: string, many: string): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

export function todayText(newLeads: number, steps: readonly SequenceStep[]): string {
  if (newLeads === 0) {
    return "No leads yet";
  }

  const leads = counted(newLeads, "lead", "leads");
  const [first] = walkSequence(steps);

  if (first === undefined || waitMs(first.step.wait, 1) > time.ONE_HOUR) {
    return leads;
  }

  const { count, many, one } = sequenceDailyLimits[first.step.type];
  return `${leads}, ${counted(Math.min(newLeads, count), one, many)}`;
}

export function dailyLimitText(
  steps: readonly SequenceStep[],
  channel: SendingAccountKind,
): string | null {
  const limits = walkSequence(steps)
    .map(({ step: { type } }) => type)
    .filter((type) => {
      const { channel: ofType, kind } = sequenceStepDefinitions[type];
      return ofType === channel && kind === "send";
    })
    .map((type) => sequenceDailyLimits[type])
    .map(({ count, many, one }) => counted(count, one, many));

  return limits.length === 0 ? null : [...new Set(limits)].join(", ");
}

export function signedOutText(channel: SendingAccountKind, sender: string | null): string {
  const whom = sender === null ? "you" : firstNameOf(sender);
  return `${sendingAccountNames[channel]} signed ${whom} out.`;
}

export function unavailableText(channel: SendingAccountKind): string {
  return `${sendingAccountNames[channel]} isn't available right now.`;
}

export function stillHeld(held: HeldChannels, sending: SendingDto | undefined): HeldChannels {
  const accounts = sending?.status === "on" ? sending.accounts : [];
  const channelsHeldAs = (reason: keyof HeldChannels) =>
    [...held.signedOut, ...held.unavailable].filter((channel) => {
      const account = accounts.find(({ kind }) => kind === channel);
      return account === undefined
        ? held[reason].includes(channel)
        : HELD_AS[account.state] === reason;
    });

  return { signedOut: channelsHeldAs("signedOut"), unavailable: channelsHeldAs("unavailable") };
}

/** Whether a sequence can't just go on, but has to be started again from the accounts of whoever asks. */
export function needsNewStart(error: unknown, { kind }: SequenceRun): boolean {
  return kind === "switch" && error instanceof ApiError && SENDER_ERRORS.includes(error.message);
}

export function runErrorText(error: unknown): string {
  return (
    (error instanceof ApiError ? RUN_ERRORS.get(error.message) : undefined) ??
    campaignErrorText(error, "That didn't work. Try again.")
  );
}
