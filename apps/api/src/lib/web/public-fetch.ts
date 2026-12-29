import { ABORTED, timeoutSignal, untilAborted } from "@huglead/async-utils";
import { type AvatarMediaType, time } from "@huglead/shared/constants";
import { hostWithoutWww } from "@huglead/shared/utils";
import { discardBody } from "../http-body.js";
import { readBodyStart, readCappedBody } from "../read-capped-body.js";
import { imageTypeOf } from "./image-type.js";
import {
  createPinnedAgent,
  type PinnedAgent,
  type PinnedResponse,
  redirectTarget,
} from "./pinned-agent.js";
import { assertPublicUrlWithDns } from "./ssrf.js";

export const PAGE_LIMITS = { maxBytes: 1024 * 1024, timeoutMs: time.TEN_SECONDS };

const MAX_REDIRECTS = 3;
const PAGE_HEADERS = {
  accept: "text/html",
  "user-agent": "Mozilla/5.0 (compatible; link-check/1.0)",
};
const PAGE_TYPES: ReadonlySet<string | null> = new Set(["application/xhtml+xml", "text/html"]);

interface FetchLimits {
  maxBytes: number;
  timeoutMs: number;
}

interface PageLimits extends FetchLimits {
  signal: AbortSignal;
}

export interface PublicImage {
  body: Buffer;
  mediaType: AvatarMediaType;
}

interface Refused {
  ok: false;
  reason: string;
}

type ImageAnswer = Refused | { ok: true; image: PublicImage };

export interface PublicPage {
  html: string;
  url: URL;
}

type PageAnswer = Refused | { ok: true; page: PublicPage };

interface FollowRules {
  headers?: Record<string, string>;
  mayGoTo?: (url: string) => boolean;
  signal: AbortSignal;
}

interface PublicAnswer {
  ok: true;
  response: PinnedResponse;
  url: URL;
}

function refused(reason: string): Refused {
  return { ok: false, reason };
}

export function parseMediaType(header: string | null): string | null {
  return header?.split(";")[0]?.trim().toLowerCase() || null;
}

async function requestPublicUrl(
  agent: PinnedAgent,
  rawUrl: string,
  { headers, signal }: Pick<FollowRules, "headers" | "signal">,
): Promise<PublicAnswer | Refused> {
  const validated = await assertPublicUrlWithDns(rawUrl);

  if (!validated.ok) {
    return refused(validated.reason);
  }

  const { addresses, url } = validated;
  agent.pin(url.hostname, addresses);

  return { ok: true, response: await agent.fetch(url.toString(), { headers, signal }), url };
}

async function readImage(
  { body, headers }: PinnedResponse,
  maxBytes: number,
): Promise<ImageAnswer> {
  const isTooLarge = Number(headers.get("content-length")) > maxBytes;
  const image = body === null || isTooLarge ? null : await readCappedBody(body, maxBytes);

  if (image === null) {
    return refused(`it is empty or larger than ${String(maxBytes)} bytes`);
  }

  const mediaType = imageTypeOf(image);

  return mediaType === null
    ? refused("it is not a PNG, JPEG or WebP image")
    : { ok: true, image: { body: image, mediaType } };
}

async function followPublicUrl(
  agent: PinnedAgent,
  sourceUrl: string,
  { mayGoTo = () => true, ...request }: FollowRules,
): Promise<PublicAnswer | Refused> {
  let target = sourceUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const answer = await requestPublicUrl(agent, target, request);

    if (!answer.ok) {
      return answer;
    }

    const { response, url } = answer;
    const next = redirectTarget(response, url);

    if (next === null && response.ok) {
      return answer;
    }

    await discardBody(response);

    if (next === null) {
      return refused(`the server answered ${String(response.status)}`);
    }

    if (!mayGoTo(next)) {
      return refused("it redirects to another site");
    }

    target = next;
  }

  return refused("it redirects too often");
}

export async function fetchPublicImage(
  sourceUrl: string,
  { maxBytes, timeoutMs }: FetchLimits,
): Promise<ImageAnswer> {
  const agent = createPinnedAgent();

  try {
    const signal = AbortSignal.timeout(timeoutMs);
    const answer = await followPublicUrl(agent, sourceUrl, { signal });
    return answer.ok ? await readImage(answer.response, maxBytes) : answer;
  } finally {
    await agent.release();
  }
}

export function isSameSite(url: string, other: string): boolean {
  return hostWithoutWww(new URL(url)) === hostWithoutWww(new URL(other));
}

async function readPage(
  { body, headers }: PinnedResponse,
  maxBytes: number,
): Promise<string | null> {
  if (body === null || !PAGE_TYPES.has(parseMediaType(headers.get("content-type")))) {
    await discardBody({ body });
    return null;
  }

  return new TextDecoder().decode(await readBodyStart(body, maxBytes));
}

async function followPage(
  agent: PinnedAgent,
  sourceUrl: string,
  { maxBytes, signal }: Omit<PageLimits, "timeoutMs">,
): Promise<PageAnswer> {
  const answer = await followPublicUrl(agent, sourceUrl, {
    headers: PAGE_HEADERS,
    mayGoTo: (url) => isSameSite(url, sourceUrl),
    signal,
  });

  if (!answer.ok) {
    return answer;
  }

  const html = await readPage(answer.response, maxBytes);
  return html === null
    ? refused("it is not a web page")
    : { ok: true, page: { html, url: answer.url } };
}

export async function fetchPublicPage(
  sourceUrl: string,
  { maxBytes, signal, timeoutMs }: PageLimits,
): Promise<PageAnswer> {
  const agent = createPinnedAgent();
  const deadline = timeoutSignal(timeoutMs, signal);

  try {
    const answer = await untilAborted(
      followPage(agent, sourceUrl, { maxBytes, signal: deadline }),
      deadline,
    );
    return answer === ABORTED ? refused("it answered too late") : answer;
  } catch {
    return refused("it could not be reached");
  } finally {
    await agent.release();
  }
}

export async function firstRedirectOf(url: string, timeoutMs: number): Promise<string | null> {
  const agent = createPinnedAgent();

  try {
    const answer = await requestPublicUrl(agent, url, {
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!answer.ok) {
      return null;
    }

    await discardBody(answer.response);
    return redirectTarget(answer.response, answer.url);
  } finally {
    await agent.release();
  }
}
