import type {
  ContentNetwork,
  ContentPost,
  ContentPostOutline,
  ContentSendState,
  ContentVersion,
} from "@huglead/db";
import { contentNetworks } from "@huglead/shared/constants";
import type {
  ContentPostSummaryDto,
  ContentVersionDto,
  ContentVersionState,
} from "@huglead/shared/dtos";
import { stalledBefore } from "../engine/content/writing-request.js";
import { publicImageUrl } from "../lib/web/public-image-url.js";

type VersionFacts = Pick<
  ContentVersion,
  "network" | "postedAt" | "state" | "text" | "writing" | "writingStartedAt"
> &
  Partial<Pick<ContentVersion, "failure" | "failureDetail" | "postUrl">>;

interface PostFacts extends Pick<ContentPost, "scheduledAt" | "status"> {
  versions: readonly VersionFacts[];
}

const SENT_STATES = {
  failed: "not_sent",
  posted: "posted",
  sending: "sending",
  unsure: "unsure",
} as const satisfies Record<Exclude<ContentSendState, "idle">, ContentVersionState>;

function stateOf({ state, writing, writingStartedAt }: VersionFacts): ContentVersionState {
  if (state !== "idle") {
    return SENT_STATES[state];
  }

  return writing === "writing" && writingStartedAt < stalledBefore(new Date()) ? "failed" : writing;
}

function listedVersion(
  network: ContentNetwork,
  version: VersionFacts | undefined,
): ContentVersionDto {
  const { failure = null, failureDetail = null, postUrl = null } = version ?? {};

  return {
    failure,
    failureDetail,
    network,
    postUrl,
    state: version === undefined ? "missing" : stateOf(version),
    text: version?.writing === "ready" ? version.text : "",
  };
}

function shownNetworks(
  { status, versions }: PostFacts,
  connected: readonly ContentNetwork[],
): readonly ContentNetwork[] {
  if (status !== "out" && connected.length > 0) {
    return connected;
  }

  return contentNetworks.filter((network) =>
    versions.some((version) => {
      const wasSent = status !== "out" || version.state !== "idle";
      return version.network === network && wasSent;
    }),
  );
}

export function shownVersions(
  post: PostFacts,
  connected: readonly ContentNetwork[],
): ContentVersionDto[] {
  return shownNetworks(post, connected).map((network) =>
    listedVersion(
      network,
      post.versions.find((version) => version.network === network),
    ),
  );
}

export function whenItLeft({ scheduledAt, versions }: PostFacts): Date {
  const [first] = versions
    .flatMap(({ postedAt }) => postedAt ?? [])
    .toSorted((one, other) => one.getTime() - other.getTime());

  return first ?? scheduledAt;
}

export function toSummaryDto(
  outline: ContentPostOutline,
  connected: readonly ContentNetwork[],
): ContentPostSummaryDto {
  const { hasStoryLink, id, photoKey, publisher, status, storyId, title } = outline;
  const shown = shownVersions(outline, connected);
  const words = shown.map(({ text }) => text.replace(/\s+/g, " ").trim()).find(Boolean) ?? null;

  return {
    id,
    hasStoryLink,
    scheduledAt: whenItLeft(outline).toISOString(),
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
