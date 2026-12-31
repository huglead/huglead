import { EMPLOYEE_SIGNAL_ENDING, REACTION_SIGNAL_START, type Signal } from "@huglead/db";
import { engineConstants } from "../constants.js";
import { cleanUntrustedText, shortened, withoutLinks } from "../untrusted-text.js";

interface Engagement {
  did: string;
  post?: string;
  words?: string;
}

type PostLabel = (typeof postLabels)[keyof typeof postLabels];
type EngagedSignal = Pick<Signal, "externalId" | "kind" | "text">;

const OWN_WORDS = /^(?:comment|mention|reply):/;
const RAW_REACTION = /^Reacted \([A-Z_]+\) to /;
const PARAGRAPH = "\n\n";
export const postLabels = { employee: "The post: ", own: "Your post: " } as const;
const QUOTE_MARKS_LENGTH = ": \u201C\u201D".length;

export function hasOwnWords({ externalId }: Pick<Signal, "externalId">): boolean {
  return OWN_WORDS.test(externalId);
}

export function isReaction({ externalId }: Pick<Signal, "externalId">): boolean {
  return externalId.startsWith(REACTION_SIGNAL_START);
}

export function ownExternalId(id: string, productId: string): string {
  return `${id}:own:${productId}`;
}

export function shownSignalText({ text }: Pick<Signal, "text">, maxLength: number): string {
  return cleanUntrustedText(text, maxLength).replace(RAW_REACTION, "Reacted to ");
}

export function employeeExternalId(id: string): string {
  return `${id}${EMPLOYEE_SIGNAL_ENDING}`;
}

export function isUnderEmployeePost({ externalId }: Pick<Signal, "externalId">): boolean {
  return externalId.endsWith(EMPLOYEE_SIGNAL_ENDING);
}

function labelOf(signal: Pick<Signal, "externalId">): PostLabel {
  return isUnderEmployeePost(signal) ? postLabels.employee : postLabels.own;
}

export function describeEngagement(
  { did, post = "", words = "" }: Engagement,
  label: PostLabel = postLabels.own,
): string {
  const said = words.trim() === "" ? "" : `${PARAGRAPH}${words}`;
  return `${did}${said}${post === "" ? "" : `${PARAGRAPH}${label}${post}`}`;
}

function readEngagement(signal: Pick<Signal, "externalId" | "text">): Required<Engagement> {
  const { text } = signal;
  const beforePost = `${PARAGRAPH}${labelOf(signal)}`;
  const [did = ""] = text.split(PARAGRAPH, 1);
  const rest = text.slice(did.length);
  const quoteAt = rest.lastIndexOf(beforePost);
  const words = quoteAt === -1 ? rest : rest.slice(0, quoteAt);
  const post = quoteAt === -1 ? "" : rest.slice(quoteAt + beforePost.length);

  return { did, post, words: words.trim() };
}

export function authorWords(signal: EngagedSignal): string {
  if (isUnderEmployeePost(signal)) {
    return hasOwnWords(signal) ? readEngagement(signal).words : "";
  }

  return signal.kind === "engaging_own" ? readEngagement(signal).words : signal.text;
}

export function engagementReason(signal: Pick<Signal, "externalId" | "text">): string {
  const { did, post, words } = readEngagement(signal);
  const quoted = withoutLinks(hasOwnWords(signal) ? words : post);
  const room = engineConstants.whyNowMaxLength - did.length - QUOTE_MARKS_LENGTH;

  return quoted === "" ? did : `${did}: \u201C${shortened(quoted, room)}\u201D`;
}
