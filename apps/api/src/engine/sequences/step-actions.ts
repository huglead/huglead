import {
  type AccountAtUnipile,
  type LeadConnection,
  LeadMessageFailure,
  LeadMessageKind,
  LeadMessageState,
  LeadRelation,
  type LeadStep,
  type LeadStepChanges,
  LeadStepSkip,
  LeadStepState,
  type LeadWithContext,
  MessageChannel,
  repositories,
  type RunningSequence,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { sequenceDailyLimits } from "@huglead/shared/sequence";
import { linkedinPostId } from "@huglead/shared/utils";
import {
  type ClaimedPlaces,
  claimPlaces,
  placeFreesAt,
  type PlaceLimit,
} from "../../lib/claim-places.js";
import { reportError } from "../../lib/error-reporting.js";
import { profileAddressOf, readConnection, type ReadPerson } from "../sending/connections.js";
import { dailyLimitOf, profileLimitOf } from "../sending/daily-limit.js";
import { learnFromRefusal, pressFirst } from "../sending/press.js";
import { failureOf } from "../sending/refusal.js";
import {
  cancelRequest,
  findRequestTo,
  followPerson,
  isLimitReached,
  visitProfile,
} from "../vendors/unipile-linkedin-people.js";
import { likePost, type LinkedinPost, listPostsOf, readPost } from "../vendors/unipile-linkedin.js";
import { isGoneAtProvider } from "../vendors/unipile.js";
import { sequenceConstants } from "./constants.js";

export interface StepTask {
  account: AccountAtUnipile;
  lead: LeadWithContext;
  sequence: RunningSequence;
  settings: SequenceStep;
  step: LeadStep;
}

interface LinkedinTask extends StepTask {
  address: string;
}

type Outcome = LeadMessageFailure | LeadStepChanges;

export interface ReadyStep {
  /** Resolves to `null` when nobody can say whether it happened. */
  act: () => Promise<Outcome | null>;
  places: ClaimedPlaces;
  postId: string | null;
}

class NoPlaceError extends Error {
  public override readonly name = "NoPlaceError";

  public readonly limit: PlaceLimit;

  public constructor(limit: PlaceLimit) {
    super("No place is left in a daily limit");
    this.limit = limit;
  }
}

async function takePlace(step: LeadStep, limit: PlaceLimit): Promise<ClaimedPlaces> {
  const places = await claimPlaces([limit], { id: step.id });

  if (places === null) {
    throw new NoPlaceError(limit);
  }

  return places;
}

export function waitingUntil(at: Date): LeadStepChanges {
  return { dueAt: at, handedOutAt: null, waitsUntil: at };
}

function skippedFor(reason: LeadStepSkip): LeadStepChanges {
  return { doneAt: new Date(), skippedFor: reason, state: LeadStepState.skipped };
}

async function failureFrom(
  { account, step }: StepTask,
  err: unknown,
  startedAt: Date,
): Promise<LeadMessageFailure | null> {
  const failure = isLimitReached(err) ? LeadMessageFailure.limit_reached : failureOf(err);

  if (failure === null) {
    reportError(err, { extra: { leadStepId: step.id, phase: "sequence_step" } });
  } else {
    await learnFromRefusal(failure, { account, err, startedAt });
  }

  return failure;
}

async function readyTo(
  call: () => Promise<void>,
  task: StepTask,
  postId: string | null = null,
): Promise<ReadyStep> {
  const { account, step } = task;
  const places = await takePlace(step, dailyLimitOf(account, sequenceDailyLimits[step.type]));

  const act = async () => {
    const startedAt = new Date();

    try {
      await call();
    } catch (err) {
      return failureFrom(task, err, startedAt);
    }

    return { doneAt: new Date(), state: LeadStepState.done };
  };

  return { act, places, postId };
}

async function connectionOf({
  account,
  address,
  lead,
}: LinkedinTask): Promise<LeadConnection | null> {
  const known = await repositories.leadConnection.find({
    leadId: lead.id,
    sendingAccountId: account.id,
  });

  return known?.address === address ? known : null;
}

async function readPerson({ account, address, lead, step }: LinkedinTask): Promise<ReadPerson> {
  await takePlace(step, profileLimitOf(account));

  return readConnection(account, {
    address,
    leadId: lead.id,
    organizationId: lead.organizationId,
  });
}

async function personIdOf(task: LinkedinTask): Promise<string | null> {
  return (await connectionOf(task))?.personId ?? (await readPerson(task)).personId;
}

async function visit(task: LinkedinTask): Promise<LeadStepChanges | ReadyStep> {
  const { visitToken } = await readPerson(task);

  return visitToken === null
    ? skippedFor(LeadStepSkip.no_profile)
    : readyTo(async () => visitProfile(task.account.unipileAccountId, visitToken), task);
}

async function follow(task: LinkedinTask): Promise<LeadStepChanges | ReadyStep> {
  const personId = await personIdOf(task);

  return personId === null
    ? skippedFor(LeadStepSkip.no_profile)
    : readyTo(async () => followPerson(task.account.unipileAccountId, personId), task);
}

function mayLike(post: LinkedinPost, personId: string): boolean {
  return post.authorId === personId && post.takesReactions && !post.isLiked && !post.isRepost;
}

async function postBehindLead({ account, lead }: LinkedinTask): Promise<LinkedinPost | null> {
  const postId = linkedinPostId(lead.topSignal?.url ?? "");

  if (postId === null) {
    return null;
  }

  try {
    return await readPost(account.unipileAccountId, postId);
  } catch (err) {
    if (isGoneAtProvider(err)) {
      return null;
    }

    throw err;
  }
}

async function postToLike(task: LinkedinTask, personId: string): Promise<string | undefined> {
  const own = await postBehindLead(task);

  if (own !== null && mayLike(own, personId)) {
    return own.id;
  }

  const oldest = new Date(Date.now() - sequenceConstants.likedPostMaxAgeMs);
  const posts = await listPostsOf(task.account.unipileAccountId, personId);
  const [newest] = posts
    .flatMap(({ createdAt, ...post }) => (createdAt === null ? [] : [{ ...post, createdAt }]))
    .filter((post) => post.createdAt >= oldest && mayLike(post, personId))
    .toSorted((one, other) => other.createdAt.getTime() - one.createdAt.getTime());

  return newest?.id;
}

async function like(task: LinkedinTask): Promise<LeadStepChanges | ReadyStep> {
  const personId = await personIdOf(task);

  if (personId === null) {
    return skippedFor(LeadStepSkip.no_profile);
  }

  const postId = await postToLike(task, personId);

  return postId === undefined
    ? skippedFor(LeadStepSkip.no_post)
    : readyTo(async () => likePost(task.account.unipileAccountId, postId), task, postId);
}

async function withdraw(task: LinkedinTask): Promise<LeadStepChanges | ReadyStep> {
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

async function invite(task: LinkedinTask, answerDays: number): Promise<Outcome | null> {
  const { account, address, lead, sequence, step } = task;
  const { leadMessage } = repositories;
  const place = { leadId: lead.id, sendingAccountId: account.id };
  const previous = await leadMessage.findRequest(place);
  await pressFirst({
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
      text: "",
    },
    previous,
    userId: sequence.senderId,
  });
  const request = await leadMessage.findRequest(place);

  if (request === null) {
    return LeadMessageFailure.unavailable;
  }

  if (request.failure !== null) {
    const isConnected = (await connectionOf(task))?.relation === LeadRelation.connected;
    return isConnected ? knownNow() : request.failure;
  }

  const doneAt = new Date();

  return request.state === LeadMessageState.sent
    ? {
        answerBy: new Date(doneAt.getTime() + answerDays * time.ONE_DAY),
        doneAt,
        state: LeadStepState.done,
        tries: 0,
      }
    : null;
}

async function connect(
  task: LinkedinTask,
  answerDays: number,
): Promise<LeadStepChanges | ReadyStep> {
  return (await connectionOf(task))?.relation === LeadRelation.connected
    ? knownNow()
    : { act: async () => invite(task, answerDays), places: { keys: [], value: "" }, postId: null };
}

async function prepare(task: LinkedinTask): Promise<LeadStepChanges | ReadyStep> {
  const { settings } = task;

  switch (settings.type) {
    case "connect":
      return connect(task, settings.within);
    case "follow":
      return follow(task);
    case "like":
      return like(task);
    case "visit":
      return visit(task);
    case "withdraw":
      return withdraw(task);
    default:
      throw new Error("Steps with words can't be done yet");
  }
}

export async function prepareStep(task: StepTask): Promise<Outcome | ReadyStep> {
  const { account, lead, step } = task;
  const startedAt = new Date();
  const address = profileAddressOf(lead);

  if (address === null) {
    return skippedFor(LeadStepSkip.no_profile);
  }

  const freesAt = await placeFreesAt(dailyLimitOf(account, sequenceDailyLimits[step.type]));

  if (freesAt > new Date()) {
    return waitingUntil(freesAt);
  }

  try {
    return await prepare({ ...task, address });
  } catch (err) {
    return err instanceof NoPlaceError
      ? waitingUntil(await placeFreesAt(err.limit))
      : ((await failureFrom(task, err, startedAt)) ?? LeadMessageFailure.unavailable);
  }
}
