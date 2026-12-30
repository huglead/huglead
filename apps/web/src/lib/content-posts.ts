import { errors, httpStatus, limits, time } from "@huglead/shared/constants";
import type {
  ContentNetwork,
  ContentPostDto,
  ContentPostSummaryDto,
  ContentVersionDto,
  ContentVersionState,
} from "@huglead/shared/dtos";
import { ApiError } from "./api-response";
import { calendarOf } from "./content-calendar";
import { ALREADY_OUT, isAlreadyOut, postOutcome } from "./content-sending";

const POLL_MS = 2 * time.ONE_SECOND;
const SUGGESTED_HOUR = 10;
const START_LENGTH = 26;

const WEB_ADDRESS =
  /https?:\/\/\S|www\.\S|[\p{L}\p{N}-]+\.(?:com|io|co|net|org|ai|app|dev|eu|uk|de|fr|es|it|nl|me|info|biz|shop|store|xyz|example)\b/iu;

type PostVersions = Pick<ContentPostSummaryDto, "versions">;

type PolledPost = Pick<ContentPostSummaryDto, "status" | "versions">;

export type PostProgress = "failed" | "ready" | "writing";

export type StoryProgress = "none" | "writing" | "written";

export interface PostNeighbours {
  next: string | null;
  previous: string | null;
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

const FIRST_TO_SHOW: readonly ContentVersionState[] = ["ready", "not_sent", "unsure"];

export function firstToShow(
  versions: readonly Pick<ContentVersionDto, "network" | "state">[],
): ContentNetwork | null {
  const first = versions.find(({ state }) => FIRST_TO_SHOW.includes(state)) ?? versions[0];

  return first?.network ?? null;
}

function isOnItsWay(post: PolledPost): boolean {
  return isBeingWritten(post) || postOutcome(post) === "posting";
}

export function postsPollMs(posts: readonly PolledPost[] = []): number | false {
  return posts.some(isOnItsWay) ? POLL_MS : false;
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
  const row = [draftsOf(posts), calendarOf(posts)].find((ids) =>
    ids.some(({ id }) => id === postId),
  );
  const index = row?.findIndex(({ id }) => id === postId) ?? -1;

  return { next: row?.[index + 1]?.id ?? null, previous: row?.[index - 1]?.id ?? null };
}

const NOT_WRITTEN: ReadonlySet<ContentVersionState> = new Set(["failed", "missing"]);

export function showsPhoto({
  hasStoryLink,
  story,
  versions,
}: Pick<ContentPostSummaryDto, "hasStoryLink" | "story" | "versions">): boolean {
  return (
    hasStoryLink &&
    story.photoUrl !== null &&
    versions.some(({ network, state }) => network === "linkedin" && !NOT_WRITTEN.has(state))
  );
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

  if (isAlreadyOut(err)) {
    return ALREADY_OUT;
  }

  return err instanceof ApiError && err.status === httpStatus.NOT_FOUND
    ? "This is no longer here. Reload the page."
    : "Huglead couldn't start writing. Try again.";
}
