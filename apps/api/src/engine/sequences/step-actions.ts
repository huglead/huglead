import {
  LeadMessageFailure,
  LeadMessageKind,
  LeadMessageState,
  LeadRelation,
  type LeadStepChanges,
  LeadStepSkip,
  LeadStepState,
  MessageChannel,
  repositories,
  SendingAccountKind,
} from "@huglead/db";
import { limits, time } from "@huglead/shared/constants";
import { sequenceDailyLimits, sequenceStepDefinitions } from "@huglead/shared/sequence";
import type { ConnectSequenceStep } from "@huglead/storage-values";
import {
  type ClaimedPlaces,
  claimPlaces,
  NO_PLACES,
  placeFreesAt,
  type PlaceLimit,
  releasePlaces,
} from "../../lib/claim-places.js";
import { type AccountAtProvider, dailyLimitOf, ownerOf } from "../sending/daily-limit.js";
import { pressFirst } from "../sending/press.js";
import {
  cancelRequest,
  findRequestTo,
  followPerson,
  visitProfile,
} from "../vendors/unipile-linkedin-people.js";
import { likePost } from "../vendors/unipile-linkedin.js";
import { postOf } from "./lead-posts.js";
import { meetOnLinkedin } from "./meet-lead.js";
import { comment, email, followUp, message } from "./send-text.js";
import {
  type AddressedTask,
  addressOf,
  backInLine,
  connectionOf,
  failureFrom,
  NoPlaceError,
  NOT_REACHED,
  type Outcome,
  personIdOf,
  type Prepared,
  readPerson,
  type ReadyStep,
  skippedFor,
  type StepTask,
  takePlace,
  waitingUntil,
} from "./step-task.js";
import { isGivenUp, type StepWords, wordsFor } from "./step-words.js";

async function readyTo(
  call: () => Promise<void>,
  task: StepTask,
  postId: string | null = null,
): Promise<ReadyStep> {
  const { account, step } = task;
  const places = await takePlace(step, dailyLimitOf(account, sequenceDailyLimits[step.type]));

  const act = async () => {
    if (!(await repositories.sequenceLead.isOnStep(step))) {
      await releasePlaces(places);
      return backInLine();
    }

    const startedAt = new Date();

    try {
      await call();
    } catch (err) {
      return failureFrom(task, err, startedAt);
    }

    return { doneAt: new Date(), state: LeadStepState.done };
  };

  return { act, places, postId, text: null };
}

async function visit(task: AddressedTask): Promise<LeadStepChanges | ReadyStep> {
  const { visitToken } = await readPerson(task);

  return visitToken === null
    ? skippedFor(LeadStepSkip.no_profile)
    : readyTo(async () => visitProfile(task.account.unipileAccountId, visitToken), task);
}

async function follow(task: AddressedTask): Promise<LeadStepChanges | ReadyStep> {
  const personId = await personIdOf(task);

  return personId === null
    ? skippedFor(LeadStepSkip.no_profile)
    : readyTo(async () => followPerson(task.account.unipileAccountId, personId), task);
}

async function like(task: AddressedTask): Promise<LeadStepChanges | ReadyStep> {
  const personId = await personIdOf(task);

  if (personId === null) {
    return skippedFor(LeadStepSkip.no_profile);
  }

  const post = await postOf(
    task,
    personId,
    ({ isLiked, takesReactions }) => takesReactions && !isLiked,
  );

  return post === undefined
    ? skippedFor(LeadStepSkip.no_post)
    : readyTo(async () => likePost(task.account.unipileAccountId, post.id), task, post.id);
}

async function withdraw(task: AddressedTask): Promise<LeadStepChanges | ReadyStep> {
  const { unipileAccountId } = task.account;
  const personId = await personIdOf(task);
  const requestId = personId === null ? null : await findRequestTo(unipileAccountId, personId);

  if (requestId !== null) {
    return readyTo(async () => cancelRequest(unipileAccountId, requestId), task);
  }

  const { relation } = await readPerson(task);
  const isConnected = relation === LeadRelation.connected;

  return skippedFor(isConnected ? LeadStepSkip.connected : LeadStepSkip.no_invitation);
}

function knownNow(): LeadStepChanges {
  return { doneAt: new Date(), state: LeadStepState.known };
}

interface Note {
  places: ClaimedPlaces;
  text: string;
}

const NO_NOTE: Note = { places: NO_PLACES, text: "" };

async function invite(
  task: AddressedTask,
  answerDays: number,
  { places, text }: Note,
): Promise<Outcome | null> {
  const { account, address, lead, sequence, step } = task;
  const { leadMessage } = repositories;
  const place = { leadId: lead.id, sendingAccountId: account.id };
  const previous = await leadMessage.findRequest(place);
  const pressed = await pressFirst({
    account,
    leadStepId: step.id,
    message: {
      channel: MessageChannel.direct,
      id: previous?.id ?? crypto.randomUUID(),
      kind: LeadMessageKind.request,
      leadId: lead.id,
      organizationId: lead.organizationId,
      pressId: crypto.randomUUID(),
      sendTo: address,
      subject: null,
      text,
    },
    previous,
    userId: sequence.senderId,
  });

  if (pressed === "refused" && !(await repositories.sequenceLead.isOnStep(step))) {
    await releasePlaces(places);
    return backInLine();
  }

  await repositories.leadStep.savePerson(lead.id);
  const request = await leadMessage.findRequest(place);

  if (request === null) {
    return LeadMessageFailure.unavailable;
  }

  if (request.failure === LeadMessageFailure.note_refused) {
    await releasePlaces(places);
    return { ...backInLine(), isNoteRefused: true };
  }

  if (request.failure !== null) {
    const isConnected = (await connectionOf(task))?.relation === LeadRelation.connected;

    if (!isConnected) {
      return request.failure;
    }

    await releasePlaces(places);
    return knownNow();
  }

  if (request.text !== text) {
    await releasePlaces(places);
  }

  const doneAt = new Date();

  return request.state === LeadMessageState.sent
    ? {
        answerBy: new Date(doneAt.getTime() + answerDays * time.ONE_DAY),
        answerDays,
        doneAt,
        state: LeadStepState.done,
        tries: 0,
      }
    : null;
}

function noteLimitOf(account: AccountAtProvider): PlaceLimit {
  return {
    count: limits.MAX_INVITATION_NOTES_PER_MONTH,
    key: `sending:note:${ownerOf(account)}`,
    lifetimeMs: time.THIRTY_DAYS,
  };
}

async function noteFor(
  task: AddressedTask,
  settings: ConnectSequenceStep,
): Promise<LeadStepChanges | StepWords | null> {
  const { address: sendTo, lead } = task;
  const conversation = await repositories.leadMessage.listByLead({
    leadId: lead.id,
    organizationId: lead.organizationId,
  });

  return wordsFor(task, { conversation, kind: "note", sendTo, settings });
}

function readyToInvite(
  task: AddressedTask,
  { within }: ConnectSequenceStep,
  note: Note,
  text: ReadyStep["text"] = null,
): ReadyStep {
  return {
    act: async () => invite(task, within, note),
    places: note.places,
    postId: null,
    text,
  };
}

/** An invitation goes out without its note rather than not at all. */
async function connect(task: AddressedTask, settings: ConnectSequenceStep): Promise<Prepared> {
  if ((await connectionOf(task))?.relation === LeadRelation.connected) {
    return knownNow();
  }

  const { account, step } = task;
  const hasNote = settings.note && !step.isNoteRefused;
  const places = hasNote ? await claimPlaces([noteLimitOf(account)], { id: step.id }) : null;

  if (places === null) {
    return readyToInvite(task, settings, NO_NOTE);
  }

  let words: LeadStepChanges | StepWords | null = null;

  try {
    words = await noteFor(task, settings);
  } finally {
    if (words === null || !("text" in words)) {
      await releasePlaces(places);
    }
  }

  if (words !== null && "text" in words) {
    const { lastReplyId, text } = words;
    return readyToInvite(task, settings, { places, text }, { emailAddress: null, lastReplyId });
  }

  return words !== null && isGivenUp(words) ? readyToInvite(task, settings, NO_NOTE) : words;
}

async function prepare(task: AddressedTask): Promise<Prepared> {
  const { step } = task.entry;

  switch (step.type) {
    case "comment":
      return comment(task, step);
    case "connect":
      return connect(task, step);
    case "email":
      return email(task, step);
    case "follow":
      return follow(task);
    case "followup":
      return followUp(task, step);
    case "like":
      return like(task);
    case "message":
      return message(task, step);
    case "visit":
      return visit(task);
    case "withdraw":
      return withdraw(task);
  }
}

export async function prepareStep(task: StepTask): Promise<LeadMessageFailure | Prepared> {
  const { account, lead, step } = task;
  const startedAt = new Date();
  const { channel } = sequenceStepDefinitions[step.type];
  const address = addressOf(lead, channel);

  if (address === null) {
    return skippedFor(NOT_REACHED[channel]);
  }

  const freesAt = await placeFreesAt(dailyLimitOf(account, sequenceDailyLimits[step.type]));

  if (freesAt > new Date()) {
    return waitingUntil(freesAt);
  }

  try {
    const failure = account.kind === SendingAccountKind.email ? await meetOnLinkedin(task) : null;
    return failure ?? (await prepare({ ...task, address }));
  } catch (err) {
    return err instanceof NoPlaceError
      ? waitingUntil(await placeFreesAt(err.limit))
      : ((await failureFrom(task, err, startedAt)) ?? LeadMessageFailure.unavailable);
  }
}
