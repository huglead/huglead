import {
  type LeadMessage,
  LeadMessageDirection,
  type LeadStep,
  type LeadStepChanges,
  LeadStepSkip,
  LeadStepState,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { emailHtmlOf, fillHtml, textRoleOf } from "@huglead/shared/sequence";
import { claimPlaces, releasePlaces } from "../../lib/claim-places.js";
import { plainTextOf } from "../../lib/web/html-page.js";
import { draftingConstants } from "../drafting/constants.js";
import { otherActionsOf } from "../drafting/draft.js";
import { type StepTextKind, stepTextProblems, type WrittenText } from "../drafting/step-text.js";
import { filledWith, templateDisclosure } from "../drafting/template-messages.js";
import { plainValue, type TemplateValues, templateValuesOf } from "../drafting/template-values.js";
import { type StepDraft, writeStep } from "../drafting/write-step.js";
import { shownCompaniesOf, topGradeOf } from "../lead-facts.js";
import { personNameOf } from "../person-name.js";
import { reportFailure } from "../report-failure.js";
import { wasNeverSent } from "../sending/connections.js";
import type { LinkedinPost } from "../vendors/unipile-linkedin.js";
import { sequenceConstants } from "./constants.js";
import { hasWords } from "./lead-posts.js";
import { skippedFor, type StepTask, waitingUntil } from "./step-task.js";

type WordedStep = Extract<SequenceStep, { mode: "ai" | "own" }>;

interface TextPlace {
  conversation: readonly LeadMessage[];
  kind: StepTextKind;
  post?: LinkedinPost;
  sendTo: string;
  settings: WordedStep;
}

export interface StepWords extends WrittenText {
  /** What the lead wrote last when these words were chosen. */
  lastReplyId: string | null;
}

const { writerPlaceMs, writerPlaces } = draftingConstants;

function filledHtml(html: string, values: TemplateValues): string | null {
  let isMissing = false;
  const filled = fillHtml(html, (variable, fallback) => {
    const value = values[variable] ?? fallback;
    isMissing ||= value === null;
    return value;
  });

  return isMissing ? null : filled;
}

function filledText(template: string, values: TemplateValues): string | null {
  const { missing, text } = filledWith(template, values);
  return missing.length === 0 ? text : null;
}

/** What the team wrote, or `null` when a detail about this lead is missing. */
function ownBodyOf(
  settings: WordedStep,
  values: TemplateValues,
  { product }: StepTask,
): Pick<WrittenText, "html" | "text"> | null {
  if ("format" in settings && settings.format === "html") {
    const html = filledHtml(emailHtmlOf(settings), values);
    return html === null ? null : { html, text: plainTextOf(html) };
  }

  const text = filledText(settings.text, values);

  if (text === null) {
    return null;
  }

  const disclosure =
    settings.type === "comment" ? templateDisclosure(settings.text, values, product) : null;

  return { html: null, text: disclosure === null ? text : `${text}\n\n${disclosure}` };
}

function ownWordsOf(
  settings: WordedStep,
  values: TemplateValues,
  task: StepTask,
): WrittenText | null {
  if (settings.mode === "ai") {
    return null;
  }

  const body = ownBodyOf(settings, values, task);
  const subject = settings.type === "email" ? filledText(settings.subject, values) : undefined;

  return body === null || subject === null
    ? null
    : { ...body, subject: subject?.replaceAll(/\s+/gu, " ").trim() ?? null };
}

/** What Huglead says in its own words when it can't be sent as the team wrote it. */
function wantedTextOf(settings: WordedStep): string | null {
  if (settings.mode === "ai") {
    return null;
  }

  return "format" in settings && settings.format === "html"
    ? plainTextOf(emailHtmlOf(settings))
    : settings.text;
}

function waitForWords({ wordsFailedAt }: LeadStep): LeadStepChanges {
  const now = new Date();
  const failedAt = wordsFailedAt ?? now;

  return now.getTime() - failedAt.getTime() >= sequenceConstants.wordsGivenUpAfterMs
    ? skippedFor(LeadStepSkip.not_written)
    : { ...waitingUntil(new Date(now.getTime() + time.ONE_HOUR)), wordsFailedAt: failedAt };
}

export function isGivenUp(words: LeadStepChanges): boolean {
  return words.state === LeadStepState.skipped;
}

/** Resolves to `null` when the words are there now, or somebody else is writing them. */
async function write(
  { sequence, step }: StepTask,
  draft: StepDraft,
  writtenFor: { lastReplyId: string | null; reader: string; target: string },
): Promise<LeadStepChanges | null> {
  const places = await claimPlaces(
    [
      { count: 1, key: `engine:step-words:${step.id}`, lifetimeMs: writerPlaceMs },
      { count: writerPlaces, key: "engine:writer", lifetimeMs: writerPlaceMs },
    ],
    { id: step.id },
  );

  if (places === null) {
    return null;
  }

  try {
    const written = await writeStep(draft);

    if (written === null) {
      return waitForWords(step);
    }

    await repositories.leadStep.change(step, {
      words: { ...writtenFor, ...written, changeId: sequence.changeId },
      wordsFailedAt: null,
    });
    return null;
  } finally {
    await reportFailure("writer_place", async () => releasePlaces(places), {
      leadStepId: step.id,
    });
  }
}

/**
 * The words to send right now. Words that Huglead has to write first take a while, so they are
 * only saved: `null` says that the step has to be looked at again from the start.
 */
export async function wordsFor(
  task: StepTask,
  { conversation, kind, post, sendTo, settings }: TextPlace,
): Promise<LeadStepChanges | StepWords | null> {
  const { lead, product, sequence, step } = task;
  const [companies, sender, grades] = await Promise.all([
    shownCompaniesOf([lead]),
    repositories.user.findById(sequence.senderId),
    repositories.signalGrade.listByLeadIds([lead.id]),
  ]);
  const values = templateValuesOf(lead, companies.get(lead.id), sender?.name);
  const incoming = conversation.filter(
    ({ direction, isAutomatic }) => direction === LeadMessageDirection.incoming && !isAutomatic,
  );
  const lastReplyId = incoming.at(-1)?.id ?? null;
  const reader = JSON.stringify(values);
  const target = post?.id ?? sendTo;
  const outgoing = conversation.filter(
    (message) => message.direction === LeadMessageDirection.outgoing && !wasNeverSent(message),
  );
  const earlierTexts = outgoing.map(({ text }) => text);
  const problemsOf = (text: WrittenText) => stepTextProblems(text, { earlierTexts, kind, sendTo });
  const own = ownWordsOf(settings, values, task);

  if (own !== null && problemsOf(own).length === 0) {
    return { ...own, lastReplyId };
  }

  const { words } = step;
  const isStillFitting =
    words?.changeId === sequence.changeId &&
    words.lastReplyId === lastReplyId &&
    words.reader === reader &&
    words.target === target;
  const saved = isStillFitting ? { html: null, subject: words.subject, text: words.text } : null;

  if (saved !== null && problemsOf(saved).length === 0) {
    return { ...saved, lastReplyId };
  }

  if (post !== undefined && !hasWords(post)) {
    return skippedFor(LeadStepSkip.no_post);
  }

  return write(
    task,
    {
      conversation: conversation.filter((message) => !wasNeverSent(message)),
      grade: topGradeOf(lead, grades),
      kind,
      lead,
      otherActions: post === undefined ? otherActionsOf(lead, grades) : [],
      ownText: wantedTextOf(settings),
      post: post ?? null,
      problemsOf,
      product,
      role: textRoleOf(sequence.steps, step.stepId),
      signature: plainValue(personNameOf(sender?.name).first),
    },
    { lastReplyId, reader, target },
  );
}
