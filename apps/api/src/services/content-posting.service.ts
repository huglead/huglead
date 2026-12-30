import {
  type ContentPostPlace,
  type ContentPostWithStory,
  type ContentVersion,
  type ContentVersionPlace,
  repositories,
  type StartSendingInput,
} from "@huglead/db";
import { type ErrorCode, errors, httpStatus } from "@huglead/shared/constants";
import { postTextProblem } from "@huglead/shared/utils";
import { HTTPException } from "hono/http-exception";
import { stalledBefore } from "../engine/content/writing-request.js";
import { enqueueTogether } from "../engine/enqueue.js";
import { reportFailure } from "../engine/report-failure.js";
import { requireNetworksInUse } from "./content-networks.js";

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

function isBeingWritten({ writing, writingStartedAt }: ContentVersion): boolean {
  return writing === "writing" && writingStartedAt >= stalledBefore(new Date());
}

function isPostable({ network, text }: ContentVersion): boolean {
  return postTextProblem(network, text) === null;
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
    const post = await requirePost({ id, organizationId });

    if (post.status === "out") {
      throw conflict(errors.CONTENT_ALREADY_OUT);
    }

    const networks = await requireNetworksInUse(organizationId);
    const versions = post.versions.filter(({ network }) => networks.includes(network));
    const ready = versions.filter(({ writing }) => writing === "ready");

    if (versions.some(isBeingWritten) || ready.length === 0 || !ready.every(isPostable)) {
      throw conflict(errors.CONTENT_NOT_READY);
    }

    const at = new Date();

    if (!(await repositories.contentPost.publish({ id, organizationId }, at))) {
      await requirePost({ id, organizationId });
      throw conflict(errors.CONTENT_ALREADY_OUT);
    }

    const versionIds = ready.map((version) => version.id);
    await this.startSending({ at, postId: id, versionIds });
    await queueSending(versionIds);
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
      await requirePost({ id: postId, organizationId });
      throw conflict(errors.CONTENT_ALREADY_OUT);
    }

    await queueSending([version.id]);
  }

  private async startSending(sending: StartSendingInput): Promise<void> {
    let hasStarted = false;

    try {
      hasStarted = await repositories.contentVersion.startSending(sending);
    } finally {
      if (!hasStarted) {
        await repositories.contentPost.returnUnsentToDrafts(sending.postId);
      }
    }

    if (!hasStarted) {
      throw conflict(errors.CONTENT_NOT_READY);
    }
  }
}
