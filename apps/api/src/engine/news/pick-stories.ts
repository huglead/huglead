import type { NewsStoryCreate } from "@huglead/db";
import { hostWithoutWww, isOnDomain } from "@huglead/shared/utils";
import { engineConstants } from "../constants.js";
import { siteOf } from "../enrichment/company-identity.js";
import { inTurns } from "../in-turns.js";
import { EXCLUDED_DOMAINS } from "../sources/web-page.js";
import { cleanUntrustedText, shortened } from "../untrusted-text.js";
import { parseWebUrl } from "../web-url.js";
import { isPressRelease } from "./press-release.js";

export interface FoundStory {
  description: string | null;
  id: string;
  language: string | null;
  photoUrl: string | null;
  publishedAt: Date | null;
  publisher: string | null;
  title: string | null;
  type: string | null;
  url: string;
}

export interface PickedStory extends Omit<NewsStoryCreate, "photoPendingUntil"> {
  photoUrl: string | null;
}

const EDITORIAL = "editorial";
const ENGLISH = "en";
const SAME_WORDS_SHARE = 0.8;
const SAME_START_WORDS = 4;
const MAX_PUBLISHER_LENGTH = 80;
const MAX_SUMMARY_LENGTH = 400;
const MAX_TITLE_LENGTH = 200;
const WORD = /[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu;
const PUBLISHER_MARKS = ["- ", "– ", "— ", "| "];
const SOCIAL_NETWORKS = [
  ...EXCLUDED_DOMAINS,
  "bsky.app",
  "facebook.com",
  "instagram.com",
  "pinterest.com",
  "threads.com",
  "threads.net",
  "tiktok.com",
  "youtu.be",
  "youtube.com",
];

function plainText(text: string | null, maxLength = Number.POSITIVE_INFINITY): string {
  return shortened(cleanUntrustedText(text ?? "", Number.POSITIVE_INFINITY), maxLength);
}

function withoutPublisher(title: string, publisher: string, host: string): string {
  const endings = [
    ...PUBLISHER_MARKS.flatMap((mark) => [publisher, host].map((name) => ({ mark, name }))),
    { mark: " By ", name: host },
  ];
  const ending = endings.find(
    ({ mark, name }) =>
      title.slice(-name.length).toLowerCase() === name.toLowerCase() &&
      title.slice(0, -name.length).endsWith(mark),
  );

  return ending === undefined
    ? title
    : title.slice(0, -(ending.mark.length + ending.name.length)).trimEnd();
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().replaceAll("’", "'").match(WORD) ?? [];
}

function shareWords(words: ReadonlySet<string>, others: ReadonlySet<string>, of: number): boolean {
  return [...words].filter((word) => others.has(word)).length >= SAME_WORDS_SHARE * of;
}

function ownSummary(line: string, title: string): string {
  const summary = shortened(line, MAX_SUMMARY_LENGTH);
  const words = new Set(wordsOf(summary));
  const isRepeat = shareWords(words, new Set(wordsOf(title)), words.size);

  return isRepeat ? "" : summary;
}

function securePhotoUrl(photoUrl: string | null): string | null {
  const url = parseWebUrl(photoUrl ?? "");
  return url?.protocol === "https:" ? url.href : null;
}

function toPickedStory(found: FoundStory, ownDomain: string | null): PickedStory | null {
  const page = parseWebUrl(found.url);

  if (
    page === null ||
    found.publishedAt === null ||
    found.type !== EDITORIAL ||
    found.language !== ENGLISH ||
    isPressRelease(found.description ?? "")
  ) {
    return null;
  }

  const host = hostWithoutWww(page);
  const publisher = plainText(found.publisher, MAX_PUBLISHER_LENGTH) || host;
  const title = withoutPublisher(plainText(found.title), publisher, host);
  const [firstLine = ""] = (found.description ?? "").split("\n", 1);
  const unwanted = ownDomain === null ? SOCIAL_NETWORKS : [...SOCIAL_NETWORKS, ownDomain];

  if (wordsOf(title).length === 0 || unwanted.some((domain) => isOnDomain(host, domain))) {
    return null;
  }

  page.hash = "";

  return {
    photoUrl: securePhotoUrl(found.photoUrl),
    publishedAt: found.publishedAt,
    publisher,
    summary: ownSummary(withoutPublisher(plainText(firstLine), publisher, host), title),
    title: shortened(title, MAX_TITLE_LENGTH),
    url: page.href,
    vendorStoryId: found.id,
  };
}

function startOf(words: readonly string[]): string {
  return words.slice(0, SAME_START_WORDS).join(" ");
}

function hasSameTitle(title: string, otherTitle: string): boolean {
  const [words, otherWords] = [wordsOf(title), wordsOf(otherTitle)];
  const [unique, otherUnique] = [new Set(words), new Set(otherWords)];

  return (
    startOf(words) === startOf(otherWords) ||
    shareWords(unique, otherUnique, Math.max(unique.size, otherUnique.size))
  );
}

function isSameStory(story: PickedStory, other: PickedStory): boolean {
  return (
    story.vendorStoryId === other.vendorStoryId ||
    story.url === other.url ||
    (story.photoUrl !== null && story.photoUrl === other.photoUrl) ||
    hasSameTitle(story.title, other.title)
  );
}

export function pickStories(
  lists: ReadonlyArray<readonly FoundStory[]>,
  ownUrl: string | null,
): PickedStory[] {
  const ownSite = parseWebUrl(ownUrl ?? "");
  const ownDomain = ownSite === null ? null : siteOf(hostWithoutWww(ownSite));
  const picked: PickedStory[] = [];

  for (const found of inTurns(lists)) {
    const story = toPickedStory(found, ownDomain);

    if (story !== null && !picked.some((earlier) => isSameStory(story, earlier))) {
      picked.push(story);
    }
  }

  return picked.slice(0, engineConstants.contentNews.maxStories);
}
