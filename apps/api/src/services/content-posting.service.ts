import {
  type ContentNetwork,
  type ContentPostPlace,
  type ContentPostWithStory,
  type ContentVersion,
  type ContentVersionPlace,
  type DueContentPost,
  repositories,
} from "@huglead/db";
import { type ErrorCode, errors, httpStatus } from "@huglead/shared/constants";
import { canPostAt, postTextProblem } from "@huglead/shared/utils";
import { HTTPException } from "hono/http-exception";
import { stalledBefore } from "../engine/content/writing-request.js";
import { enqueueTogether } from "../engine/enqueue.js";
import { reportFailure } from "../engine/report-failure.js";
import {
  connectedNetworks,
  isContentOn,
  networksLeft,
  requireNetworksInUse,
} from "./content-networks.js";

interface ScheduleInput extends ContentPostPlace {
  scheduledAt: Date;
  userId: string;
}

interface PostToSend {
  networks: ContentNetwork[];
  post: ContentPostWithStory;
  versions: ContentVersion[];
}

function conflict(message: ErrorCode): HTTPException {
  return new HTTPException(httpStatus.CONFLICT, { message });
}

async function requirePost(place: ContentPostPlace): Promise<ContentPostWithStory> {
  const post = await repositories.contentPost.findOfOrganization(place);

  if (post === null) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  return post;
}

// A press that passed every check and still changed nothing: somebody was faster, or the switch
// went off in between.
async function refusedPress(
  place: ContentPostPlace,
  isWaiting: (post: ContentPostWithStory) => boolean,
): Promise<HTTPException> {
  const [post, isOn] = await Promise.all([requirePost(place), isContentOn(place.organizationId)]);

  return conflict(isWaiting(post) && !isOn ? errors.CONTENT_OFF : errors.CONTENT_ALREADY_OUT);
}

async function requireNotOut(place: ContentPostPlace): Promise<ContentPostWithStory> {
  const post = await requirePost(place);

  if (post.status === "out") {
    throw conflict(errors.CONTENT_ALREADY_OUT);
  }

  return post;
}

function isBeingWritten({ writing, writingStartedAt }: ContentVersion): boolean {
  return writing === "writing" && writingStartedAt >= stalledBefore(new Date());
}

function isPostable({ network, text }: ContentVersion): boolean {
  return postTextProblem(network, text) === null;
}

function readyVersions(
  post: ContentPostWithStory,
  networks: readonly ContentNetwork[],
): ContentVersion[] {
  const versions = post.versions.filter(({ network }) => networks.includes(network));
  const ready = versions.filter(({ writing }) => writing === "ready");

  return versions.some(isBeingWritten) || !ready.every(isPostable) ? [] : ready;
}

async function queueSending(versionIds: readonly string[]): Promise<void> {
  await reportFailure(
    "content_send_enqueue",
    () =>
      enqueueTogether(
        versionIds.map((versionId) => ({ body: { type: "content.send", versionId } })),
      ),
    { versionIds },
  );
}

export class ContentPostingService {
  public async publish({ id, organizationId }: ContentPostPlace): Promise<void> {
    const { versions } = await this.requirePostToSend({ id, organizationId });
    const at = new Date();

    if (!(await repositories.contentPost.publish({ id, organizationId }, at))) {
      throw await refusedPress({ id, organizationId }, ({ status }) => status !== "out");
    }

    if (!(await this.startSending(id, versions, at))) {
      throw conflict(errors.CONTENT_NOT_READY);
    }
  }

  public async schedule({
    id,
    organizationId,
    scheduledAt,
    userId: scheduledById,
  }: ScheduleInput): Promise<void> {
    if (!canPostAt(scheduledAt, new Date())) {
      throw new HTTPException(httpStatus.BAD_REQUEST, { message: errors.INVALID_DATA });
    }

    const place = { id, organizationId };
    const { networks, post } = await this.requirePostToSend(place);

    if (post.status === "draft") {
      await repositories.contentVersion.includeNetworks(id, networks);
    }

    if (!(await repositories.contentPost.schedule(place, { scheduledAt, scheduledById }))) {
      await requirePost(place);
      throw conflict(errors.CONTENT_ALREADY_OUT);
    }
  }

  public async unschedule(place: ContentPostPlace): Promise<void> {
    if (!(await repositories.contentPost.unschedule(place))) {
      await requireNotOut(place);
    }
  }

  public async leave({ id, organizationId, scheduledAt }: DueContentPost): Promise<void> {
    const [post, connected] = await Promise.all([
      repositories.contentPost.findOfOrganization({ id, organizationId }),
      connectedNetworks(organizationId),
    ]);
    const versions = post === null ? [] : readyVersions(post, networksLeft(post, connected));
    const at = new Date();

    if (versions.length > 0 && (await repositories.contentPost.leave({ id, scheduledAt }, at))) {
      await this.startSending(id, versions, at);
    }
  }

  public async sendAgain({ network, organizationId, postId }: ContentVersionPlace): Promise<void> {
    const post = await requirePost({ id: postId, organizationId });
    const version = post.versions.find((one) => one.network === network);

    if (version === undefined || version.state === "idle") {
      throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
    }

    if (version.state !== "failed") {
      throw conflict(errors.CONTENT_ALREADY_OUT);
    }

    if (!(await requireNetworksInUse(organizationId)).includes(network)) {
      throw conflict(errors.CONTENT_ACCOUNT_REQUIRED);
    }

    if (!isPostable(version)) {
      throw conflict(errors.CONTENT_NOT_READY);
    }

    if (!(await repositories.contentVersion.sendAgain(version.id, new Date()))) {
      throw await refusedPress({ id: postId, organizationId }, ({ versions }) =>
        versions.some(({ id, state }) => id === version.id && state === "failed"),
      );
    }

    await queueSending([version.id]);
  }

  private async requirePostToSend(place: ContentPostPlace): Promise<PostToSend> {
    const post = await requireNotOut(place);
    const networks = networksLeft(post, await requireNetworksInUse(place.organizationId));

    if (networks.length === 0) {
      throw conflict(errors.CONTENT_ACCOUNT_REQUIRED);
    }

    const versions = readyVersions(post, networks);

    if (versions.length === 0) {
      throw conflict(errors.CONTENT_NOT_READY);
    }

    return { networks, post, versions };
  }

  private async startSending(
    postId: string,
    versions: readonly ContentVersion[],
    at: Date,
  ): Promise<boolean> {
    const versionIds = versions.map(({ id }) => id);
    let hasStarted = false;

    try {
      hasStarted = await repositories.contentVersion.startSending({ at, postId, versionIds });
    } finally {
      if (!hasStarted) {
        await repositories.contentPost.returnUnsentToDrafts(postId);
      }
    }

    if (hasStarted) {
      await queueSending(versionIds);
    }

    return hasStarted;
  }
}
