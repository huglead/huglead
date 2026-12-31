import type {
  AiScoreLevel,
  LeadMessageDto,
  LeadSignalDto,
  LeadStatus,
  MessageChannel,
  SignalKind,
  SignalSource,
} from "@huglead/shared/dtos";
import type { ChipProps } from "@huglead/ui";
import { oneLine } from "./one-line";

interface SignalLabelInput {
  kind: SignalKind;
  source: SignalSource;
}

export const sourceNames: Record<SignalSource, string> = {
  linkedin: "LinkedIn",
  reddit: "Reddit",
  web: "the web",
  x: "X",
};

export const leadStatusLabels: Record<LeadStatus, string> = {
  new: "Preparing",
  ready: "Ready",
  contacted: "Contacted",
  replied: "Replied",
  meeting: "Meeting",
  won: "Won",
  rejected: "Rejected",
  hidden: "Hidden",
};

export const leadStatusColors: Record<LeadStatus, NonNullable<ChipProps["color"]>> = {
  new: "neutral",
  ready: "accent",
  contacted: "neutral",
  replied: "success",
  meeting: "success",
  won: "success",
  rejected: "danger",
  hidden: "neutral",
};

export const aiScoreLabels: Record<AiScoreLevel, string> = {
  "1": "Possible fit",
  "2": "Good fit",
  "3": "Strong fit",
};

export const signalKindLabels: Record<SignalKind, string> = {
  asking: "Asked",
  complaining: "Complained",
  describing: "Described the problem",
  engaging: "Engaged with a competitor",
  engaging_own: "Engaged with you",
  hiring: "Hiring",
  funding: "Raised funding",
  launch: "Launched something new",
  job_change: "Started a new role",
};

export const shortSignalLabels: Record<SignalKind, string> = {
  ...signalKindLabels,
  describing: "Shared a problem",
  engaging: "Engaged",
  launch: "Launched",
  job_change: "New role",
};

const WRITTEN_KINDS: ReadonlySet<SignalKind> = new Set(["asking", "complaining", "describing"]);

export function signalLabel({ kind, source }: SignalLabelInput): string {
  const label = signalKindLabels[kind];
  return WRITTEN_KINDS.has(kind) ? `${label} on ${sourceNames[source]}` : label;
}

const HINT_LENGTH = 120;

export interface SignalHint {
  isReason: boolean;
  text: string;
}

export function signalHint(
  { text, whyNow }: Pick<LeadSignalDto, "text" | "whyNow">,
  leadReason: string | null,
): SignalHint | null {
  const start = [...oneLine(text ?? "")].slice(0, HINT_LENGTH).join("");

  if (whyNow !== null && (whyNow !== leadReason || start === "")) {
    return { isReason: true, text: whyNow };
  }

  return start === "" ? null : { isReason: false, text: start };
}

export function sourceLinkLabel(source: SignalSource): string {
  return source === "web" ? "Open page" : `Open on ${sourceNames[source]}`;
}

export const messageChannelLabels: Record<MessageChannel, string> = {
  direct: "Direct message",
  reply: "Public reply",
  email: "Email",
};

const messageLinkLabels: Record<MessageChannel, string> = {
  direct: "Open profile",
  reply: "Open post",
  email: "Open email",
};

export interface MessageLink {
  href: string;
  label: string;
}

export function mailtoHref(address: string, subject: string | null): string {
  return subject === null
    ? `mailto:${address}`
    : `mailto:${address}?subject=${encodeURIComponent(subject)}`;
}

export function messageLink({
  channel,
  sendTo,
  subject,
}: Pick<LeadMessageDto, "channel" | "sendTo" | "subject">): MessageLink | null {
  if (sendTo === null) {
    return null;
  }

  return {
    href: channel === "email" ? mailtoHref(sendTo, subject ?? "") : sendTo,
    label: messageLinkLabels[channel],
  };
}
