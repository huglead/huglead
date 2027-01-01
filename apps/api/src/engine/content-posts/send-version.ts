import {
  ContentAccountStatus,
  ContentFailure,
  type ContentSendChange,
  ContentSendState,
  type ContentVersionWithPost,
  type HeldContentAccount,
  type HeldContentVersion,
  repositories,
} from "@huglead/db";
import { httpStatus } from "@huglead/shared/constants";
import { reportError, reportMessage } from "../../lib/error-reporting.js";
import { engineConstants } from "../constants.js";
import { checkContentAccount } from "../content-accounts/check-accounts.js";
import { reportFailure } from "../report-failure.js";
import {
  AdaptlyPostError,
  type AdaptlyPostProgress,
  createDraft,
  deletePost,
  isMovedAway,
  publishDraft,
  readPost,
} from "../vendors/adaptlypost.js";

const { publishArrivesWithinMs, triedForMs, unsureAfterMs } = engineConstants.contentPosting;

type AnsweredStatuses = ReadonlySet<number | null>;

const RATE_LIMITED: AnsweredStatuses = new Set([httpStatus.TOO_MANY_REQUESTS]);

const REFUSALS: AnsweredStatuses = new Set([
  httpStatus.BAD_REQUEST,
  httpStatus.UNAUTHORIZED,
  httpStatus.FORBIDDEN,
]);

const ENDED: ReadonlySet<ContentSendState> = new Set([
  ContentSendState.idle,
  ContentSendState.posted,
]);

const MAYBE_PUBLISHED: AnsweredStatuses = new Set([httpStatus.BAD_REQUEST, httpStatus.NOT_FOUND]);

type SentVersion = ContentVersionWithPost & HeldContentVersion;

interface EarlierTry {
  adaptlyPostId: string;
  progress: AdaptlyPostProgress | null;
}

function isOver(ms: number, since: Date | null): boolean {
  return Date.now() - Number(since) > ms;
}

function isAnswer(err: unknown, statuses: AnsweredStatuses): err is AdaptlyPostError {
  return err instanceof AdaptlyPostError && statuses.has(err.status);
}

async function change(
  version: ContentVersionWithPost,
  changed: ContentSendChange,
): Promise<boolean> {
  return repositories.contentVersion.changeSending(version, changed);
}

async function fail(
  version: ContentVersionWithPost,
  failure: ContentFailure,
  failureDetail: string | null = null,
): Promise<void> {
  await change(version, {
    accountId: null,
    failure,
    failureDetail,
    publishAskedAt: null,
    state: ContentSendState.failed,
  });
}

async function findAccount({
  network,
  post: { organizationId },
}: ContentVersionWithPost): Promise<HeldContentAccount | null> {
  return repositories.contentAccount.findConnected({ network, organizationId });
}

async function isSignedOut(version: ContentVersionWithPost): Promise<boolean> {
  const account = await findAccount(version);

  if (account !== null) {
    const { id: accountId } = account;
    await reportFailure("content_account_check", () => checkContentAccount(accountId), {
      accountId,
    });
  }

  return (await findAccount(version))?.status !== ContentAccountStatus.active;
}

async function failAtNetwork(
  version: ContentVersionWithPost,
  detail: string | null,
): Promise<void> {
  if (await isSignedOut(version)) {
    await fail(version, ContentFailure.signed_out);
  } else {
    await fail(version, ContentFailure.refused, detail);
  }
}

async function failRefused(
  version: ContentVersionWithPost,
  refusal: AdaptlyPostError,
): Promise<void> {
  if (refusal.status === httpStatus.BAD_REQUEST) {
    await failAtNetwork(version, refusal.detail);
    return;
  }

  reportError(refusal, { extra: { versionId: version.id } });
  await fail(version, ContentFailure.unavailable);
}

async function leaveOut(version: ContentVersionWithPost): Promise<void> {
  const { postId } = version;
  await repositories.contentPost.markUndecided(postId, new Date());
  const isLeftOut = await change(version, {
    accountId: null,
    isIncluded: false,
    sendingSince: null,
    state: ContentSendState.idle,
  });

  if (isLeftOut) {
    await repositories.contentPost.returnUnsentToDrafts(postId);
  }
}

function mayGoOut(
  post: AdaptlyPostProgress | null,
  { writingStartedAt }: ContentVersionWithPost,
  { connectedAt }: HeldContentAccount,
): boolean {
  return (
    post?.state === "waiting" &&
    (post.place === "ours" || Number(connectedAt) > writingStartedAt.getTime())
  );
}

async function letOldPostGo(version: SentVersion, account: HeldContentAccount): Promise<boolean> {
  const { adaptlyPostId, id: versionId, network } = version;
  const old = await readPost(adaptlyPostId, network);

  if (old?.state === "published") {
    await repositories.contentVersion.markPosted(version, old);
    return false;
  }

  if (mayGoOut(old, version, account)) {
    await change(version, { publishAskedAt: new Date() });
    return false;
  }

  await repositories.contentOldPost.add({ id: adaptlyPostId, versionId });
  return change(version, { adaptlyPostId: null });
}

async function letUnkeptDraftGo(adaptlyPostId: string, versionId: string): Promise<void> {
  await reportFailure(
    "content_draft_let_go",
    async () => {
      if (!(await repositories.contentOldPost.add({ id: adaptlyPostId, versionId }))) {
        await deletePost(adaptlyPostId);
      }
    },
    { versionId },
  );
}

async function keepDraft(
  version: ContentVersionWithPost,
  draft: Pick<HeldContentVersion, "accountId" | "adaptlyPostId">,
): Promise<boolean> {
  let isKept = false;

  try {
    isKept = await change(version, draft);
  } finally {
    if (!isKept) {
      await letUnkeptDraftGo(draft.adaptlyPostId, version.id);
    }
  }

  return isKept;
}

async function storeDraft(
  version: ContentVersionWithPost,
  { adaptlyAccountId, id: accountId }: HeldContentAccount,
): Promise<string | null> {
  const { network, post, text } = version;
  const link = network === "linkedin" && post.hasStoryLink ? post.story.url : null;

  try {
    const adaptlyPostId = await createDraft({ accountId: adaptlyAccountId, link, text });
    return (await keepDraft(version, { accountId, adaptlyPostId })) ? adaptlyPostId : null;
  } catch (err) {
    if (!isAnswer(err, REFUSALS)) {
      throw err;
    }

    await failRefused(version, err);
    return null;
  }
}

function hasPost(version: ContentVersionWithPost): version is SentVersion {
  return version.adaptlyPostId !== null;
}

async function earlierTriesOf(version: ContentVersionWithPost): Promise<EarlierTry[]> {
  const tries: EarlierTry[] = [];

  for (const { id: adaptlyPostId } of await repositories.contentOldPost.listOfVersion(version.id)) {
    tries.push({ adaptlyPostId, progress: await readProgress({ ...version, adaptlyPostId }) });
  }

  return tries;
}

async function holdEarlierTry(
  version: ContentVersionWithPost,
  { adaptlyPostId }: EarlierTry,
  publishAskedAt: Date | null,
): Promise<void> {
  const { adaptlyPostId: heldId, id: versionId } = version;

  if (heldId !== null) {
    await repositories.contentOldPost.add({ id: heldId, versionId });
  }

  await change(version, { accountId: null, adaptlyPostId, publishAskedAt });
}

async function isOutFromEarlierTry(
  version: ContentVersionWithPost,
  tries: readonly EarlierTry[],
): Promise<boolean> {
  for (const earlier of tries) {
    const { adaptlyPostId, progress } = earlier;

    if (progress?.state === "published") {
      await holdEarlierTry(version, earlier, version.publishAskedAt);
      await repositories.contentVersion.markPosted({ adaptlyPostId, id: version.id }, progress);
      return true;
    }
  }

  return false;
}

async function isLeavingFromEarlierTry(
  version: ContentVersionWithPost,
  account: HeldContentAccount,
): Promise<boolean> {
  const tries = await earlierTriesOf(version);

  if (await isOutFromEarlierTry(version, tries)) {
    return true;
  }

  const waiting = tries.findLast(({ progress }) => mayGoOut(progress, version, account));

  if (waiting !== undefined) {
    await holdEarlierTry(version, waiting, new Date());
  }

  return waiting !== undefined;
}

async function isReady(
  { accountId, adaptlyPostId, network }: SentVersion,
  account: HeldContentAccount,
): Promise<boolean> {
  if (accountId !== account.id) {
    return false;
  }

  const post = await readPost(adaptlyPostId, network);
  return post !== null && !isMovedAway(post);
}

async function draftFor(
  version: ContentVersionWithPost,
  account: HeldContentAccount,
): Promise<string | null> {
  if (hasPost(version) && !(await isReady(version, account))) {
    return (await letOldPostGo(version, account))
      ? draftFor({ ...version, adaptlyPostId: null }, account)
      : null;
  }

  return (await isLeavingFromEarlierTry(version, account))
    ? null
    : (version.adaptlyPostId ?? storeDraft(version, account));
}

async function publish(version: SentVersion): Promise<void> {
  const publishAskedAt = new Date();
  const asked = { ...version, publishAskedAt };

  if (!(await repositories.contentVersion.claimPublishing(version, publishAskedAt))) {
    await sendVersion(version.id);
    return;
  }

  try {
    const { awaitingApproval } = await publishDraft(version.adaptlyPostId);

    if (awaitingApproval) {
      reportMessage("AdaptlyPost wants a person to approve Huglead's posts", "error");
      await fail(asked, ContentFailure.unavailable);
    }
  } catch (err) {
    if (isAnswer(err, RATE_LIMITED)) {
      await change(asked, { publishAskedAt: null });
      throw err;
    }

    if (isAnswer(err, MAYBE_PUBLISHED)) {
      await look(asked, err);
      return;
    }

    if (!isAnswer(err, REFUSALS)) {
      throw err;
    }

    await failRefused(asked, err);
  }
}

async function giveUpFinding(version: ContentVersionWithPost): Promise<void> {
  if (version.state !== ContentSendState.sending) {
    return;
  }

  if (await change(version, { state: ContentSendState.unsure })) {
    reportMessage("Huglead couldn't find out if a post went out", "error", {
      extra: { versionId: version.id },
    });
  }
}

async function readProgress(version: SentVersion): Promise<AdaptlyPostProgress | null> {
  try {
    return await readPost(version.adaptlyPostId, version.network);
  } catch (err) {
    if (version.state === ContentSendState.sending && isOver(unsureAfterMs, version.sendingSince)) {
      return { place: "ours", state: "waiting" };
    }

    throw err;
  }
}

async function isTakenAway(
  version: SentVersion,
  progress: AdaptlyPostProgress | null,
): Promise<boolean> {
  if (!isMovedAway(progress)) {
    return false;
  }

  const account = await findAccount(version);
  return account !== null && !mayGoOut(progress, version, account);
}

async function look(version: SentVersion, refusal?: AdaptlyPostError): Promise<void> {
  const { publishAskedAt, sendingSince } = version;
  const progress = await readProgress(version);

  if (progress?.state === "published") {
    await repositories.contentVersion.markPosted(version, progress);
    return;
  }

  if (publishAskedAt === null) {
    return;
  }

  if (progress?.state === "failed") {
    await failAtNetwork(version, progress.detail);
    return;
  }

  if (progress?.state !== "draft" && !(await isTakenAway(version, progress))) {
    if (progress === null || isOver(unsureAfterMs, sendingSince)) {
      await giveUpFinding(version);
    }
    return;
  }

  if (refusal !== undefined && progress?.state === "draft") {
    await failRefused(version, refusal);
    return;
  }

  if (version.state === ContentSendState.unsure) {
    await fail(version, ContentFailure.unavailable);
    return;
  }

  if (isOver(publishArrivesWithinMs, publishAskedAt)) {
    await change(version, { publishAskedAt: null });
    await sendVersion(version.id);
  }
}

export async function sendVersion(id: string): Promise<void> {
  const version = await repositories.contentVersion.findWithPost({ id });

  if (version?.state !== ContentSendState.sending) {
    return;
  }

  if (hasPost(version) && version.publishAskedAt !== null) {
    await look(version);
    return;
  }

  if (isOver(triedForMs, version.sendingSince)) {
    await fail(version, ContentFailure.unavailable);
    return;
  }

  const account = await findAccount(version);

  if (account === null) {
    await leaveOut(version);
    return;
  }

  if (account.status === ContentAccountStatus.signed_out) {
    await fail(version, ContentFailure.signed_out);
    return;
  }

  const adaptlyPostId = await draftFor(version, account);

  if (adaptlyPostId !== null) {
    await publish({ ...version, adaptlyPostId });
  }
}

export async function lookAtVersion(id: string): Promise<void> {
  const version = await repositories.contentVersion.findWithPost({ id });

  if (version === null || ENDED.has(version.state)) {
    return;
  }

  const isOut = await isOutFromEarlierTry(version, await earlierTriesOf(version));

  if (!isOut && hasPost(version)) {
    await look(version);
  }
}
