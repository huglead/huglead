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
  publishDraft,
  readPost,
} from "../vendors/adaptlypost.js";

const { publishArrivesWithinMs, triedForMs, unsureAfterMs } = engineConstants.contentPosting;

const PLACEHOLDER = "Huglead is writing this post: ";

type AnsweredStatuses = ReadonlySet<number | null>;

const RATE_LIMITED: AnsweredStatuses = new Set([httpStatus.TOO_MANY_REQUESTS]);

const REFUSALS: AnsweredStatuses = new Set([
  httpStatus.BAD_REQUEST,
  httpStatus.UNAUTHORIZED,
  httpStatus.FORBIDDEN,
]);

const MAYBE_PUBLISHED: AnsweredStatuses = new Set([httpStatus.BAD_REQUEST, httpStatus.NOT_FOUND]);

type SentVersion = ContentVersionWithPost & HeldContentVersion;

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

async function letOldPostGo(version: SentVersion): Promise<boolean> {
  const { adaptlyPostId, id: versionId, network } = version;
  const old = await readPost(adaptlyPostId, network);

  if (old?.state === "published") {
    await repositories.contentVersion.markPosted(version, old);
    return false;
  }

  if (old?.state === "waiting") {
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

async function isLeavingFromEarlierTry(version: ContentVersionWithPost): Promise<boolean> {
  let waitingId: string | null = null;

  for (const { id: adaptlyPostId } of await repositories.contentOldPost.listOfVersion(version.id)) {
    const old = await readPost(adaptlyPostId, version.network);

    if (old?.state === "published") {
      await change(version, { adaptlyPostId });
      await repositories.contentVersion.markPosted({ adaptlyPostId, id: version.id }, old);
      return true;
    }

    if (old?.state === "waiting" && old.isOnNetwork) {
      waitingId = adaptlyPostId;
    }
  }

  if (waitingId !== null) {
    await change(version, {
      accountId: null,
      adaptlyPostId: waitingId,
      publishAskedAt: new Date(),
    });
  }

  return waitingId !== null;
}

async function newDraftFor(
  version: ContentVersionWithPost,
  account: HeldContentAccount,
): Promise<string | null> {
  return (await isLeavingFromEarlierTry(version)) ? null : storeDraft(version, account);
}

async function isReady(
  { accountId, adaptlyPostId, network }: SentVersion,
  account: HeldContentAccount,
): Promise<boolean> {
  if (accountId !== account.id) {
    return false;
  }

  const held = await readPost(adaptlyPostId, network);

  if (held?.state === "draft") {
    return !held.texts.some((text) => text.startsWith(PLACEHOLDER));
  }

  return held !== null;
}

async function draftFor(
  version: ContentVersionWithPost,
  account: HeldContentAccount,
): Promise<string | null> {
  if (!hasPost(version)) {
    return newDraftFor(version, account);
  }

  if (await isReady(version, account)) {
    return version.adaptlyPostId;
  }

  return (await letOldPostGo(version))
    ? newDraftFor({ ...version, adaptlyPostId: null }, account)
    : null;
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
    if (isOver(unsureAfterMs, version.sendingSince)) {
      return { isOnNetwork: true, state: "waiting" };
    }

    throw err;
  }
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

  if (progress?.state !== "draft") {
    if (progress === null || isOver(unsureAfterMs, sendingSince)) {
      await giveUpFinding(version);
    }
    return;
  }

  if (refusal !== undefined) {
    await failRefused(version, refusal);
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

  if (version !== null && hasPost(version) && version.state !== ContentSendState.posted) {
    await look(version);
  }
}
