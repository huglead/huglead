import { type LeadMessage, type SendingAccount, SendingAccountKind } from "@huglead/db";
import { cleanUntrustedText } from "@huglead/shared/utils";
import { derivedUuid } from "../../lib/idempotency.js";

const MAX_TEXT_LENGTH = 10_000;
const MAX_READ_LENGTH = 2 * MAX_TEXT_LENGTH;

const MAX_INTRODUCTION_LINES = 3;
const MIN_WRAPPED_LENGTH = 70;

const DATE = /\b\d{4}\b|\b\d{1,2}([./-])\d{1,2}\1\d{2}\b/u;
const INTRODUCTION_END = /[:：]\s*$/u;
const SEPARATOR = /^\s*(?:_{10,}|-{2,}\s*Original Message\s*-{2,})\s*$/iu;
const REPLY_PREFIX = /^re\s*:/iu;
const TIME = /(?<![\d.])\d{1,2}[.:]\d{2}(?!\.?\d)/u;

export function receivedIdOf(
  {
    id,
    kind,
    organizationId,
    providerUserId,
  }: Pick<SendingAccount, "id" | "kind" | "organizationId" | "providerUserId">,
  providerId: string,
): string {
  const receiver =
    kind === SendingAccountKind.email && providerUserId !== null
      ? JSON.stringify([organizationId, providerUserId])
      : id;

  return derivedUuid(`received:${receiver}`, providerId);
}

export function momentAfter(
  conversation: ReadonlyArray<Pick<LeadMessage, "occurredAt">>,
  wanted: Date,
): Date {
  const next = conversation.map(({ occurredAt }) => occurredAt.getTime() + 1);
  return new Date(Math.max(Math.min(wanted.getTime(), Date.now()), ...next));
}

export function answerSubject(subject: string | null): string | null {
  return subject === null || REPLY_PREFIX.test(subject) ? subject : `Re: ${subject}`;
}

export function receivedText(text: string): string {
  return cleanUntrustedText(text.slice(0, MAX_READ_LENGTH), MAX_TEXT_LENGTH);
}

function isBlank(line: string): boolean {
  return line.trim() === "";
}

function isQuoted(line: string): boolean {
  return line.startsWith(">");
}

function introductionLines(lines: readonly string[]): number {
  if (!INTRODUCTION_END.test(lines.at(-1) ?? "")) {
    return 0;
  }

  const nearest = lines.slice(-MAX_INTRODUCTION_LINES);
  const wrapped = nearest.slice(
    nearest.findLastIndex((line) => isBlank(line) || (DATE.test(line) && TIME.test(line))),
  );
  const isWrapped = !wrapped.some(isBlank) && wrapped.join(" ").length >= MIN_WRAPPED_LENGTH;

  return isWrapped ? wrapped.length : 1;
}

export function withoutQuotes(text: string): string {
  const lines = text.split("\n");
  const separatorAt = lines.findIndex((line) => SEPARATOR.test(line));
  const written = separatorAt === -1 ? lines : lines.slice(0, separatorAt);
  const quoteAt = written.findIndex(isQuoted);
  const isCut =
    quoteAt !== -1 && written.slice(quoteAt).every((line) => isQuoted(line) || isBlank(line));
  const own = isCut ? written.slice(0, quoteAt) : written;

  if (own.length === lines.length) {
    return text;
  }

  const above = own.slice(0, own.findLastIndex((line) => !isBlank(line)) + 1);
  const shown = above.slice(0, above.length - introductionLines(above)).join("\n");

  return shown.trim() || text;
}
