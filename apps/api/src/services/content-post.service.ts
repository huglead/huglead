import {
  repositories,
  type ContentOutlineInput,
  type ContentPostOutline,
  type ContentPostPlace,
  type ContentVersion,
  type ContentVersionPlace,
} from "@huglead/db";
import {
  contentLimits,
  errors,
  httpStatus,
  writtenNetworks,
  type WrittenNetwork,
} from "@huglead/shared/constants";
import type {
  ContentPostDto,
  ContentPostSummaryDto,
  ContentVersionState,
} from "@huglead/shared/dtos";
import type { CreateContentPostBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { randomUUID } from "node:crypto";
import {
  returnWritingPlace,
  stalledBefore,
  takeWritingPlace,
  type WritingRequest,
} from "../engine/content/writing-request.js";
import { enqueue } from "../engine/enqueue.js";
import { reportFailure } from "../engine/report-failure.js";
import { publicImageUrl } from "../lib/web/public-image-url.js";
import { toNewsStoryDto } from "./content.service.js";

interface CreatePostInput extends CreateContentPostBody {
  organizationId: string;
  userId: string;
}

interface WriteVersionInput extends ContentPostPlace {
  network: WrittenNetwork;
  userId: string;
}

interface QueuedWriting {
  organizationId: string;
  request: WritingRequest;
  start: () => Promise<boolean>;
  undo: () => Promise<void>;
  userId: string;
}

interface SaveTextInput extends ContentVersionPlace {
  network: WrittenNetwork;
  text: string;
}

type VersionFacts = Pick<ContentVersion, "network" | "text" | "writing" | "writingStartedAt">;

interface ListedVersion {
  network: WrittenNetwork;
  state: ContentVersionState;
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

function listedVersion(
  network: WrittenNetwork,
  version: VersionFacts | undefined,
  now: Date,
): ListedVersion {
  if (version === undefined) {
    return { network, state: "missing", text: "" };
  }

  const { text, writing, writingStartedAt } = version;
  const isStalled = writing === "writing" && writingStartedAt < stalledBefore(now);

  return {
    network,
    state: isStalled ? "failed" : writing,
    text: writing === "ready" ? text : "",
  };
}

function shownVersions(
  versions: readonly VersionFacts[],
  connected: readonly WrittenNetwork[],
): ListedVersion[] {
  const now = new Date();
  const versionOn = (network: WrittenNetwork) =>
    versions.find((version) => version.network === network);
  const shown =
    connected.length > 0
      ? connected
      : writtenNetworks.filter((network) => versionOn(network) !== undefined);

  return shown.map((network) => listedVersion(network, versionOn(network), now));
}

function toSummaryDto(
  {
    hasStoryLink,
    id,
    photoKey,
    publisher,
    scheduledAt,
    status,
    storyId,
    title,
    versions,
  }: ContentPostOutline,
  connected: readonly WrittenNetwork[],
): ContentPostSummaryDto {
  const shown = shownVersions(versions, connected);
  const words = shown.map(({ text }) => text.replace(/\s+/g, " ").trim()).find(Boolean) ?? null;

  return {
    id,
    hasStoryLink,
    scheduledAt: scheduledAt.toISOString(),
    status,
    story: {
      id: storyId,
      photoUrl: photoKey === null ? null : publicImageUrl(photoKey),
      publisher,
      title,
    },
    versions: shown.map(({ network, state }) => ({ network, state })),
    words,
  };
}

export class ContentPostService {
  public async list(organizationId: string): Promise<ContentPostSummaryDto[]> {
    const connected = await this.connectedNetworks(organizationId);
    return this.listSummaries({ organizationId }, connected);
  }

  public async read({ id, organizationId }: ContentPostPlace): Promise<ContentPostDto> {
    const [post, connected] = await Promise.all([
      repositories.contentPost.findOfOrganization({ id, organizationId }),
      this.connectedNetworks(organizationId),
    ]);

    if (post === null) {
      throw notFound();
    }

    const { hasStoryLink, scheduledAt, status, story, storyId, versions } = post;

    return {
      id,
      hasStoryLink,
      scheduledAt: scheduledAt.toISOString(),
      status,
      story: { ...toNewsStoryDto(story, new Date()), url: story.url },
      storyPosts: await this.listSummaries({ organizationId, storyId }, connected),
      versions: shownVersions(versions, connected),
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

    const networks = await this.writableNetworks(organizationId);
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
          id,
          organizationId,
          scheduledAt: new Date(scheduledAt),
          storyId,
        });

        return repositories.contentVersion.startWriting(request, stalledBefore(startedAt));
      },
      undo: () => repositories.contentPost.deleteById(id),
      userId,
    });

    return this.read({ id, organizationId });
  }

  public async writeVersion({
    id,
    network,
    organizationId,
    userId,
  }: WriteVersionInput): Promise<ContentPostDto> {
    const place = { id, organizationId };
    const post = await this.read(place);

    if (!(await this.writableNetworks(organizationId)).includes(network)) {
      throw conflict(errors.CONTENT_ACCOUNT_REQUIRED);
    }

    const state = post.versions.find((version) => version.network === network)?.state;

    if (state !== "failed" && state !== "missing") {
      return post;
    }

    const startedAt = new Date();
    const request = { networks: [network], postId: id, startedAt };

    await this.queueWriting({
      organizationId,
      request,
      start: () => repositories.contentVersion.startWriting(request, stalledBefore(startedAt)),
      undo: () => repositories.contentVersion.failWriting(request),
      userId,
    });

    return this.read(place);
  }

  public async saveText({ text, ...place }: SaveTextInput): Promise<void> {
    if (text.length > MAX_SAVED_TEXT_LENGTH[place.network]) {
      throw new HTTPException(httpStatus.BAD_REQUEST, { message: errors.INVALID_DATA });
    }

    if (!(await repositories.contentVersion.saveText(place, text))) {
      throw notFound();
    }
  }

  public async setStoryLink(place: ContentPostPlace, hasStoryLink: boolean): Promise<void> {
    if (!(await repositories.contentPost.setStoryLink(place, hasStoryLink))) {
      throw notFound();
    }
  }

  public async discard(place: ContentPostPlace): Promise<void> {
    if (!(await repositories.contentPost.discard(place, new Date()))) {
      throw notFound();
    }
  }

  public async restore(place: ContentPostPlace): Promise<void> {
    if (!(await repositories.contentPost.restore(place))) {
      throw notFound();
    }
  }

  private async connectedNetworks(organizationId: string): Promise<WrittenNetwork[]> {
    const accounts = await repositories.contentAccount.listConnected(organizationId);
    const connected = new Set(accounts.map(({ network }) => network));

    return writtenNetworks.filter((network) => connected.has(network));
  }

  private async writableNetworks(organizationId: string): Promise<WrittenNetwork[]> {
    const [settings, networks] = await Promise.all([
      repositories.contentSettings.findByOrganizationId(organizationId),
      this.connectedNetworks(organizationId),
    ]);

    if (settings?.isOn === false) {
      throw conflict(errors.CONTENT_OFF);
    }

    if (networks.length === 0) {
      throw conflict(errors.CONTENT_ACCOUNT_REQUIRED);
    }

    return networks;
  }

  private async listSummaries(
    posts: Pick<ContentOutlineInput, "organizationId" | "storyId">,
    connected: readonly WrittenNetwork[],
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
    undo,
    userId,
  }: QueuedWriting): Promise<void> {
    if (!(await takeWritingPlace(organizationId, request))) {
      throw new HTTPException(httpStatus.TOO_MANY_REQUESTS, {
        message: errors.CONTENT_WRITING_LIMIT_REACHED,
      });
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
        userId,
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
