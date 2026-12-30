import type { NewsStoryCreate } from "@huglead/db";
import { hostWithoutWww, isOnDomain } from "@huglead/shared/utils";
import { engineConstants } from "../constants.js";
import { siteOf } from "../enrichment/company-identity.js";
import { EXCLUDED_DOMAINS } from "../sources/web-page.js";
import { cleanUntrustedText, shortened } from "../untrusted-text.js";
import { parseWebUrl } from "../web-url.js";

export interface FoundStory {
  id: string;
  language: string | null;
  photoUrl: string | null;
  publishedAt: Date | null;
  publisher: string | null;
  summary: string | null;
  title: string | null;
  type: string | null;
  url: string;
}

export interface PickedStory extends Omit<NewsStoryCreate, "photoPendingUntil"> {
  photoUrl: string | null;
}

const EDITORIAL = "editorial";
const ENGLISH = "en";
const SAME_TITLE_SHARE = 0.8;
const MAX_PUBLISHER_LENGTH = 80;
const MAX_SUMMARY_LENGTH = 400;
const MAX_TITLE_LENGTH = 200;
const WORD = /[\p{L}\p{N}]+/gu;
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

function plainText(text: string | null, maxLength: number): string {
  return shortened(cleanUntrustedText(text ?? "", Number.POSITIVE_INFINITY), maxLength);
}

function securePhotoUrl(photoUrl: string | null): string | null {
  const url = parseWebUrl(photoUrl ?? "");
  return url?.protocol === "https:" ? url.href : null;
}

function toPickedStory(found: FoundStory, ownDomain: string | null): PickedStory | null {
  const page = parseWebUrl(found.url);
  const title = plainText(found.title, MAX_TITLE_LENGTH);

  if (
    page === null ||
    found.publishedAt === null ||
    found.type !== EDITORIAL ||
    found.language !== ENGLISH ||
    wordsOf(title).size === 0
  ) {
    return null;
  }

  const host = hostWithoutWww(page);
  const unwanted = ownDomain === null ? SOCIAL_NETWORKS : [...SOCIAL_NETWORKS, ownDomain];

  if (unwanted.some((domain) => isOnDomain(host, domain))) {
    return null;
  }

  page.hash = "";

  return {
    photoUrl: securePhotoUrl(found.photoUrl),
    publishedAt: found.publishedAt,
    publisher: plainText(found.publisher, MAX_PUBLISHER_LENGTH) || host,
    summary: plainText(found.summary, MAX_SUMMARY_LENGTH),
    title,
    url: page.href,
    vendorStoryId: found.id,
  };
}

function wordsOf(title: string): Set<string> {
  return new Set(title.toLowerCase().match(WORD));
}

function hasSameTitle(title: string, other: string): boolean {
  const words = wordsOf(title);
  const otherWords = wordsOf(other);
  const shared = [...words].filter((word) => otherWords.has(word)).length;

  return shared >= SAME_TITLE_SHARE * Math.max(words.size, otherWords.size);
}

function isSameStory(story: PickedStory, other: PickedStory): boolean {
  return (
    story.vendorStoryId === other.vendorStoryId ||
    story.url === other.url ||
    hasSameTitle(story.title, other.title)
  );
}

function inTurns<T>(lists: ReadonlyArray<readonly T[]>): T[] {
  const longest = Math.max(0, ...lists.map(({ length }) => length));

  return Array.from({ length: longest }, (_, rank) =>
    lists.flatMap((list) => list.slice(rank, rank + 1)),
  ).flat();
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
