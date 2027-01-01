import {
  type LeadMessage,
  LeadMessageFailure,
  LeadMessageKind,
  LeadMessageState,
  LeadRelation,
  type LeadStepChanges,
  LeadStepSkip,
  LeadStepState,
  MessageChannel,
  type OutgoingMessage,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { sequenceDailyLimits } from "@huglead/shared/sequence";
import { linkedinPostId } from "@huglead/shared/utils";
import type {
  EmailSequenceStep,
  FollowUpSequenceStep,
  MessageSequenceStep,
  PlainSequenceStep,
} from "@huglead/storage-values";
import { releasePlaces } from "../../lib/claim-places.js";
import { answerSubject } from "../sending/conversation.js";
import { dailyLimitOf } from "../sending/daily-limit.js";
import { findCopyOf } from "../sending/look-up.js";
import { isSameAddress } from "../sending/mail-identity.js";
import { pressStep } from "../sending/press.js";
import type { LinkedinPost } from "../vendors/unipile-linkedin.js";
import { hasWords, postOf } from "./lead-posts.js";
import {
  type AddressedTask,
  backInLine,
  connectionOf,
  type Outcome,
  personIdOf,
  type Prepared,
  readPerson,
  type ReadyStep,
  skippedFor,
  takePlace,
} from "./step-task.js";
import { wordsFor } from "./step-words.js";

type CommentSequenceStep = Extract<PlainSequenceStep, { type: "comment" }>;

type TextSettings =
  CommentSequenceStep | EmailSequenceStep | FollowUpSequenceStep | MessageSequenceStep;

interface Envelope {
  channel: MessageChannel;
  conversation: readonly LeadMessage[];
  post?: LinkedinPost;
  repliesTo: LeadMessage | null;
  sendTo: string;
  /** Instead of the subject in the words. */
  subject?: string | null;
}

interface Letter extends Pick<Envelope, "repliesTo">, Pick<ReadyStep, "places"> {
  message: OutgoingMessage;
  settings: TextSettings;
}

const SKIPPED_AFTER: Readonly<Partial<Record<LeadMessageFailure, LeadStepSkip>>> = {
  comments_closed: LeadStepSkip.no_post,
  post_gone: LeadStepSkip.no_post,
  relation_changed: LeadStepSkip.not_connected,
};

function doneNow(settings: TextSettings): LeadStepChanges {
  const doneAt = new Date();
  const answerDays = "within" in settings ? settings.within : null;
  const answerBy =
    answerDays === null ? null : new Date(doneAt.getTime() + answerDays * time.ONE_DAY);

  return { answerBy, answerDays, doneAt, state: LeadStepState.done, tries: 0 };
}

async function conversationOf({ lead }: AddressedTask): Promise<LeadMessage[]> {
  return repositories.leadMessage.listByLead({
    leadId: lead.id,
    organizationId: lead.organizationId,
  });
}

function hasComeBack(conversation: readonly LeadMessage[], address: string): boolean {
  return conversation.some(
    ({ sendTo, state }) => state === LeadMessageState.bounced && isSameAddress(sendTo, address),
  );
}

async function send(
  { account, sequence, step }: AddressedTask,
  { message, places, repliesTo, settings }: Letter,
  claimedAt: Date,
): Promise<Outcome | null> {
  await pressStep({
    account,
    claimedAt,
    leadStepId: step.id,
    message,
    repliesTo,
    userId: sequence.senderId,
  });
  const sent = await repositories.leadMessage.findById(message.id);

  if (sent === null) {
    await releasePlaces(places);
    return backInLine();
  }

  if (sent.state === LeadMessageState.sent) {
    return doneNow(settings);
  }

  const failure = sent.state === LeadMessageState.failed ? sent.failure : null;
  const reason = failure === null ? undefined : SKIPPED_AFTER[failure];

  if (reason === undefined) {
    return failure;
  }

  await releasePlaces(places);
  return skippedFor(reason);
}

async function readyToSend(
  task: AddressedTask,
  settings: TextSettings,
  { channel, conversation, post, repliesTo, sendTo, subject }: Envelope,
): Promise<Prepared> {
  const { account, lead, step } = task;
  const { type: kind } = settings;
  const words = await wordsFor(task, { conversation, kind, post, sendTo, settings });

  if (words === null || !("text" in words)) {
    return words;
  }

  const { html, lastReplyId, text } = words;
  const places = await takePlace(step, dailyLimitOf(account, sequenceDailyLimits[kind]));
  const message = {
    channel,
    html,
    id: crypto.randomUUID(),
    kind: LeadMessageKind.step,
    leadId: lead.id,
    organizationId: lead.organizationId,
    pressId: crypto.randomUUID(),
    sendTo,
    subject: subject ?? words.subject,
    text,
  };

  return {
    act: async (claimedAt) => send(task, { message, places, repliesTo, settings }, claimedAt),
    places,
    postId: post?.id ?? null,
    text: { emailAddress: channel === MessageChannel.email ? sendTo : null, lastReplyId },
  };
}

export async function message(
  task: AddressedTask,
  settings: MessageSequenceStep,
): Promise<Prepared> {
  const { account, address: sendTo } = task;
  const known = await connectionOf(task);
  const { relation } = known?.relation === LeadRelation.connected ? known : await readPerson(task);

  if (relation !== LeadRelation.connected) {
    return skippedFor(LeadStepSkip.not_connected);
  }

  const conversation = await conversationOf(task);
  const lastInChat = conversation.findLast(
    (one) =>
      one.channel === MessageChannel.direct &&
      one.threadId !== null &&
      one.sendingAccountId === account.id &&
      isSameAddress(one.sendTo, sendTo),
  );

  return readyToSend(task, settings, {
    channel: MessageChannel.direct,
    conversation,
    repliesTo: lastInChat ?? null,
    sendTo,
  });
}

export async function comment(
  task: AddressedTask,
  settings: CommentSequenceStep,
): Promise<Prepared> {
  const personId = await personIdOf(task);

  if (personId === null) {
    return skippedFor(LeadStepSkip.no_profile);
  }

  const commented = await repositories.leadStep.listCommentedPosts(task.lead.id);
  const post = await postOf(
    task,
    personId,
    (one) =>
      one.takesComments &&
      !commented.includes(one.id) &&
      linkedinPostId(one.shareUrl) !== null &&
      (settings.mode === "own" || hasWords(one)),
  );

  return post === undefined
    ? skippedFor(LeadStepSkip.no_post)
    : readyToSend(task, settings, {
        channel: MessageChannel.reply,
        conversation: await conversationOf(task),
        post,
        repliesTo: null,
        sendTo: post.shareUrl,
      });
}

export async function email(task: AddressedTask, settings: EmailSequenceStep): Promise<Prepared> {
  const { address: sendTo } = task;
  const conversation = await conversationOf(task);

  return hasComeBack(conversation, sendTo)
    ? skippedFor(LeadStepSkip.came_back)
    : readyToSend(task, settings, {
        channel: MessageChannel.email,
        conversation,
        repliesTo: null,
        sendTo,
      });
}

export async function followUp(
  task: AddressedTask,
  settings: FollowUpSequenceStep,
): Promise<Prepared> {
  const { account, address: sendTo, entry, lead } = task;
  const { threadId: stepId } = entry.context;
  const conversation = await conversationOf(task);

  if (hasComeBack(conversation, sendTo)) {
    return skippedFor(LeadStepSkip.came_back);
  }

  const followed =
    stepId !== null && (await repositories.leadMessage.findOfStep({ leadId: lead.id, stepId }));

  if (
    !followed ||
    followed.sendingAccountId !== account.id ||
    !isSameAddress(followed.sendTo, sendTo)
  ) {
    return skippedFor(LeadStepSkip.no_thread);
  }

  const copy = followed.unipileMessageId === null ? await findCopyOf(followed, account) : followed;

  if (copy === null || copy.unipileMessageId === null) {
    return skippedFor(LeadStepSkip.no_thread);
  }

  return readyToSend(task, settings, {
    channel: MessageChannel.email,
    conversation,
    repliesTo: { ...followed, ...copy },
    sendTo,
    subject: answerSubject(followed.subject),
  });
}
