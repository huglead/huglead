import {
  repositories,
  type ContentNetwork,
  type ContentOutlineInput,
  type ContentPostPlace,
  type ContentPostWithStory,
  type ContentVersionPlace,
  type NewsStory,
} from "@huglead/db";
import { contentLimits, errors, httpStatus } from "@huglead/shared/constants";
import type { ContentPostDto, ContentPostSummaryDto } from "@huglead/shared/dtos";
import type { CreateContentPostBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { randomUUID } from "node:crypto";
import { engineConstants } from "../engine/constants.js";
import {
  isWritingCapReached,
  returnWritingPlace,
  stalledBefore,
  takeWritingPlace,
  type WritingRequest,
} from "../engine/content/writing-request.js";
import { enqueue } from "../engine/enqueue.js";
import { reportFailure } from "../engine/report-failure.js";
import { connectedNetworks, requireNetworksInUse } from "./content-networks.js";
import { shownVersions, toSummaryDto, whenItLeft } from "./content-post-view.js";
import { toNewsStoryDto } from "./content.service.js";

interface CreatePostInput extends CreateContentPostBody {
  organizationId: string;
  userId: string;
}

interface WriteVersionInput extends ContentPostPlace {
  network: ContentNetwork;
}

interface QueuedWriting {
  organizationId: string;
  request: WritingRequest;
  start: () => Promise<boolean>;
  story: Pick<NewsStory, "article">;
  undo: () => Promise<void>;
}

interface SaveTextInput extends ContentVersionPlace {
  network: ContentNetwork;
  text: string;
}

const { MAX_LISTED_POSTS, MAX_SAVED_TEXT_LENGTH } = contentLimits;
const SHOWN_WORDS_LENGTH = 160;

function notFound(): HTTPException {
  return new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
}

function conflict(message: string): HTTPException {
  return new HTTPException(httpStatus.CONFLICT, { message });
}

function limitReached(message: string): HTTPException {
  return new HTTPException(httpStatus.TOO_MANY_REQUESTS, { message });
}

export class ContentPostService {
  public async list(organizationId: string): Promise<ContentPostSummaryDto[]> {
    return this.listSummaries({ organizationId }, await connectedNetworks(organizationId));
  }

  public async read({ id, organizationId }: ContentPostPlace): Promise<ContentPostDto> {
    const [post, connected] = await Promise.all([
      this.findPost({ id, organizationId }),
      connectedNetworks(organizationId),
    ]);
    const { hasStoryLink, status, story, storyId } = post;

    return {
      id,
      hasStoryLink,
      scheduledAt: whenItLeft(post).toISOString(),
      status,
      story: { ...toNewsStoryDto(story, new Date()), url: story.url },
      storyPosts: await this.listSummaries({ organizationId, storyId }, connected),
      versions: shownVersions(post, connected),
    };
  }

  public async create({
    organizationId,
    scheduledAt,
    storyId,
    userId,
  }: CreatePostInput): Promise<ContentPostDto> {
    const story = await repositories.newsStory.findOfOrganization({ id: storyId, organizationId });

    if (story === null) {
      throw notFound();
    }

    const networks = await requireNetworksInUse(organizationId);
    const id = randomUUID();
    const startedAt = new Date();
    const request = { networks, postId: id, startedAt };

    await this.queueWriting({
      organizationId,
      request,
      start: async () => {
        await repositories.contentPost.create({
          createdAt: startedAt,
          createdById: userId,
          hasStoryLink: false,
          id,
          organizationId,
          scheduledAt: new Date(scheduledAt),
          storyId,
        });

        return repositories.contentVersion.startWriting(request, stalledBefore(startedAt));
      },
      story,
      undo: () => repositories.contentPost.deleteById(id),
    });

    return this.read({ id, organizationId });
  }

  public async writeVersion({
    id,
    network,
    organizationId,
  }: WriteVersionInput): Promise<ContentPostDto> {
    const place = { id, organizationId };
    const post = await this.read(place);

    if (!(await requireNetworksInUse(organizationId)).includes(network)) {
      throw conflict(errors.CONTENT_ACCOUNT_REQUIRED);
    }

    const state = post.versions.find((version) => version.network === network)?.state;

    if (state !== "failed" && state !== "missing") {
      return post;
    }

    const { story } = await this.findPost(place);
    const startedAt = new Date();
    const request = { networks: [network], postId: id, startedAt };

    await this.queueWriting({
      organizationId,
      request,
      start: () => repositories.contentVersion.startWriting(request, stalledBefore(startedAt)),
      story,
      undo: () => repositories.contentVersion.failWriting(request),
    });

    return this.read(place);
  }

  public async saveText({ text, ...place }: SaveTextInput): Promise<void> {
    if (text.length > MAX_SAVED_TEXT_LENGTH[place.network]) {
      throw new HTTPException(httpStatus.BAD_REQUEST, { message: errors.INVALID_DATA });
    }

    if (!(await repositories.contentVersion.saveText(place, text))) {
      throw await this.refusedChange({ ...place, id: place.postId });
    }
  }

  public async setStoryLink(place: ContentPostPlace, hasStoryLink: boolean): Promise<void> {
    if (!(await repositories.contentPost.setStoryLink(place, hasStoryLink))) {
      throw await this.refusedChange(place);
    }
  }

  public async discard(place: ContentPostPlace): Promise<void> {
    if (!(await repositories.contentPost.discard(place, new Date()))) {
      throw await this.refusedChange(place);
    }
  }

  public async restore(place: ContentPostPlace): Promise<void> {
    const discardedAfter = new Date(Date.now() - engineConstants.contentWriting.restorableForMs);

    if (!(await repositories.contentPost.restore(place, discardedAfter))) {
      throw notFound();
    }
  }

  private async findPost(place: ContentPostPlace): Promise<ContentPostWithStory> {
    const post = await repositories.contentPost.findOfOrganization(place);

    if (post === null) {
      throw notFound();
    }

    return post;
  }

  private async refusedChange({ id, organizationId }: ContentPostPlace): Promise<HTTPException> {
    const post = await repositories.contentPost.findOfOrganization({ id, organizationId });
    return post?.status === "out" ? conflict(errors.CONTENT_ALREADY_OUT) : notFound();
  }

  private async listSummaries(
    posts: Pick<ContentOutlineInput, "organizationId" | "storyId">,
    connected: readonly ContentNetwork[],
  ): Promise<ContentPostSummaryDto[]> {
    const outlines = await repositories.contentPost.listOutlines({
      ...posts,
      limit: MAX_LISTED_POSTS,
      textLength: SHOWN_WORDS_LENGTH,
    });

    return outlines.map((outline) => toSummaryDto(outline, connected));
  }

  private async queueWriting({
    organizationId,
    request,
    start,
    story,
    undo,
  }: QueuedWriting): Promise<void> {
    if (await isWritingCapReached(organizationId, request, story)) {
      throw limitReached(errors.CONTENT_MONTHLY_LIMIT_REACHED);
    }

    if (!(await takeWritingPlace(organizationId, request))) {
      throw limitReached(errors.CONTENT_WRITING_LIMIT_REACHED);
    }

    const giveBack = async () => returnWritingPlace(organizationId, request);

    try {
      if (!(await start())) {
        await giveBack();
        return;
      }

      const { networks, postId, startedAt } = request;
      await enqueue({
        type: "content.write",
        networks: [...networks],
        postId,
        startedAt: startedAt.toISOString(),
      });
    } catch (err) {
      await reportFailure("content_write_undo", async () => {
        await undo();
        await giveBack();
      });
      throw err;
    }
  }
}
