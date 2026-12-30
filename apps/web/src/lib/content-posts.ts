import {
  errors,
  httpStatus,
  limits,
  time,
  writtenNetworks,
  type WrittenNetwork,
} from "@huglead/shared/constants";
import type {
  ContentAccountDto,
  ContentNetwork,
  ContentPostDto,
  ContentPostSummaryDto,
  ContentVersionDto,
} from "@huglead/shared/dtos";
import { ApiError } from "./api-response";

const POLL_MS = 2 * time.ONE_SECOND;
const SUGGESTED_HOUR = 10;
const START_LENGTH = 26;

const WEB_ADDRESS =
  /https?:\/\/\S|www\.\S|[\p{L}\p{N}-]+\.(?:com|io|co|net|org|ai|app|dev|eu|uk|de|fr|es|it|nl|me|info|biz|shop|store|xyz|example)\b/iu;

type PostVersions = Pick<ContentPostSummaryDto, "versions">;

export type PostProgress = "failed" | "ready" | "writing";

export type StoryProgress = "none" | "writing" | "written";

export interface PostNeighbours {
  next: string | null;
  previous: string | null;
}

export function isWrittenNetwork(network: ContentNetwork): network is WrittenNetwork {
  return writtenNetworks.some((written) => written === network);
}

export function connectedNetworks(accounts: readonly ContentAccountDto[]): WrittenNetwork[] {
  return writtenNetworks.filter((network) =>
    accounts.some((account) => account.network === network),
  );
}

export function isBeingWritten({ versions }: PostVersions): boolean {
  return versions.some(({ state }) => state === "writing");
}

export function hasReadyVersion({ versions }: PostVersions): boolean {
  return versions.some(({ state }) => state === "ready");
}

export function postProgress(post: PostVersions): PostProgress {
  if (isBeingWritten(post)) {
    return "writing";
  }

  return hasReadyVersion(post) ? "ready" : "failed";
}

export function firstToShow(versions: readonly ContentVersionDto[]): ContentNetwork | null {
  return (versions.find(({ state }) => state === "ready") ?? versions[0])?.network ?? null;
}

export function postsPollMs(posts: readonly PostVersions[] = []): number | false {
  return posts.some(isBeingWritten) ? POLL_MS : false;
}

export function storyProgress(
  storyId: string,
  posts: readonly ContentPostSummaryDto[] = [],
): StoryProgress {
  const ofStory = posts.filter(({ story }) => story.id === storyId);

  if (ofStory.some(isBeingWritten)) {
    return "writing";
  }

  return ofStory.length > 0 ? "written" : "none";
}

export function draftsOf(posts: readonly ContentPostSummaryDto[]): ContentPostSummaryDto[] {
  return posts.filter(({ status }) => status === "draft");
}

export function postNeighbours(
  postId: string | null,
  posts: readonly ContentPostSummaryDto[] = [],
): PostNeighbours {
  const drafts = draftsOf(posts);
  const index = drafts.findIndex(({ id }) => id === postId);

  return index === -1
    ? { next: null, previous: null }
    : { next: drafts[index + 1]?.id ?? null, previous: drafts[index - 1]?.id ?? null };
}

export function postStart({ words }: Pick<ContentPostSummaryDto, "words">): string | null {
  return words === null || words.length <= START_LENGTH
    ? words
    : `${words.slice(0, START_LENGTH).trim()}…`;
}

export function nextFreeTime(now: Date, posts: readonly ContentPostSummaryDto[] = []): Date {
  const taken = new Set(
    posts
      .filter(({ status }) => status !== "draft")
      .map(({ scheduledAt }) => new Date(scheduledAt).toDateString()),
  );
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, SUGGESTED_HOUR);

  while (taken.has(day.toDateString())) {
    day.setDate(day.getDate() + 1);
  }

  return day;
}

export function hasWebAddress(text: string): boolean {
  return WEB_ADDRESS.test(text);
}

export function siteOf(url: string): string {
  return new URL(url).hostname.replace(/^www\./, "");
}

export function withPost(
  { id, storyPosts }: Pick<ContentPostDto, "id" | "storyPosts">,
  posts: readonly ContentPostSummaryDto[] = [],
): ContentPostSummaryDto[] {
  return [...storyPosts.filter((post) => post.id === id), ...withoutPost(posts, id)];
}

export function withoutPost(
  posts: readonly ContentPostSummaryDto[],
  postId: string,
): ContentPostSummaryDto[] {
  return posts.filter(({ id }) => id !== postId);
}

export function withVersionText(
  post: ContentPostDto,
  network: ContentNetwork,
  text: string,
): ContentPostDto {
  return {
    ...post,
    versions: post.versions.map((version) =>
      version.network === network ? { ...version, text } : version,
    ),
  };
}

export function needsContentAccount(err: Error): boolean {
  return err instanceof ApiError && err.message === errors.CONTENT_ACCOUNT_REQUIRED;
}

export function writingProblem(err: Error): string {
  const code = err instanceof ApiError ? err.message : null;

  if (code === errors.CONTENT_WRITING_LIMIT_REACHED) {
    return `That's ${String(limits.MAX_CONTENT_WRITINGS_PER_DAY)} posts written today. Huglead can write more tomorrow.`;
  }

  if (code === errors.CONTENT_OFF) {
    return "Free content is off, so no post was written.";
  }

  return err instanceof ApiError && err.status === httpStatus.NOT_FOUND
    ? "This is no longer here. Reload the page."
    : "Huglead couldn't start writing. Try again.";
}
