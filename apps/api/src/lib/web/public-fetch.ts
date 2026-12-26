import { type AvatarMediaType, isAvatarMediaType } from "@huglead/shared/constants";
import { discardBody } from "../http-body.js";
import { readCappedBody } from "../read-capped-body.js";
import {
  createPinnedAgent,
  type PinnedAgent,
  type PinnedResponse,
  redirectTarget,
} from "./pinned-agent.js";
import { assertPublicUrlWithDns } from "./ssrf.js";

const MAX_IMAGE_REDIRECTS = 3;

interface ImageLimits {
  maxBytes: number;
  timeoutMs: number;
}

interface PublicImage {
  body: Buffer;
  mediaType: AvatarMediaType;
}

interface Refused {
  ok: false;
  reason: string;
}

type ImageAnswer = Refused | { ok: true; image: PublicImage };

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
  signal: AbortSignal,
): Promise<PublicAnswer | Refused> {
  const validated = await assertPublicUrlWithDns(rawUrl);

  if (!validated.ok) {
    return refused(validated.reason);
  }

  const { addresses, url } = validated;
  agent.pin(url.hostname, addresses);

  return { ok: true, response: await agent.fetch(url.toString(), { signal }), url };
}

async function readImage(
  { body, headers }: PinnedResponse,
  maxBytes: number,
): Promise<ImageAnswer> {
  const mediaType = parseMediaType(headers.get("content-type"));

  if (body === null || mediaType === null || !isAvatarMediaType(mediaType)) {
    return refused("it is not a PNG, JPEG or WebP image");
  }

  const isTooLarge = Number(headers.get("content-length")) > maxBytes;
  const image = isTooLarge ? null : await readCappedBody(body, maxBytes);

  return image === null
    ? refused(`it is larger than ${String(maxBytes)} bytes`)
    : { ok: true, image: { body: image, mediaType } };
}

async function followImage(
  agent: PinnedAgent,
  sourceUrl: string,
  { maxBytes, timeoutMs }: ImageLimits,
): Promise<ImageAnswer> {
  const deadline = AbortSignal.timeout(timeoutMs);
  let target = sourceUrl;

  for (let hop = 0; hop <= MAX_IMAGE_REDIRECTS; hop++) {
    const answer = await requestPublicUrl(agent, target, deadline);

    if (!answer.ok) {
      return answer;
    }

    const { response, url } = answer;
    const next = redirectTarget(response, url);

    if (next === null && response.ok) {
      return readImage(response, maxBytes);
    }

    await discardBody(response);

    if (next === null) {
      return refused(`the server answered ${String(response.status)}`);
    }

    target = next;
  }

  return refused("it redirects too often");
}

export async function fetchPublicImage(
  sourceUrl: string,
  limits: ImageLimits,
): Promise<ImageAnswer> {
  const agent = createPinnedAgent();

  try {
    return await followImage(agent, sourceUrl, limits);
  } finally {
    await agent.release();
  }
}

export async function firstRedirectOf(url: string, timeoutMs: number): Promise<string | null> {
  const agent = createPinnedAgent();

  try {
    const answer = await requestPublicUrl(agent, url, AbortSignal.timeout(timeoutMs));

    if (!answer.ok) {
      return null;
    }

    await discardBody(answer.response);
    return redirectTarget(answer.response, answer.url);
  } finally {
    await agent.release();
  }
}
