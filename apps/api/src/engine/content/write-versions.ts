import { ContentNetwork, type ContentPostWithStory, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce } from "../../lib/claims.js";
import { isFeatureOn } from "../../lib/feature-flags.js";
import { engineConstants } from "../constants.js";
import { reportFailure } from "../report-failure.js";
import { askWithinCap } from "./capped-call.js";
import type { Speaker } from "./linkedin-checks.js";
import { readStory } from "./read-article.js";
import { writeText, type WritingCompany, type WritingStory } from "./write-text.js";
import {
  returnWritingPlace,
  stalledBefore,
  writingIdOf,
  type WritingRequest,
} from "./writing-request.js";

interface WritingJob {
  company: WritingCompany;
  post: ContentPostWithStory;
  productId: string;
  speaker: Speaker;
  startedAt: Date;
  story: WritingStory;
}

const { maxPostsShown, versionMaxCostMicros } = engineConstants.contentWriting;

async function mayWrite(
  { discardedAt, organizationId }: ContentPostWithStory,
  userId: string,
): Promise<boolean> {
  const settings = await repositories.contentSettings.findByOrganizationId(organizationId);
  const isOn = settings?.isOn ?? true;

  return discardedAt === null && isOn && (await isFeatureOn("free-content", userId));
}

function waitingNetworks(
  { versions }: ContentPostWithStory,
  { networks, startedAt }: WritingRequest,
): ContentNetwork[] {
  if (startedAt < stalledBefore(new Date())) {
    return [];
  }

  return networks.filter((network) =>
    versions.some(
      (version) =>
        version.network === network &&
        version.writing === "writing" &&
        version.writingStartedAt.getTime() === startedAt.getTime(),
    ),
  );
}

async function speakerOf(organizationId: string): Promise<Speaker> {
  const { linkedin: network } = ContentNetwork;
  const account = await repositories.contentAccount.findConnected({ network, organizationId });

  return account?.isCompanyPage === true ? "company" : "person";
}

async function writeVersion(
  network: ContentNetwork,
  { company, post, productId, speaker, startedAt, story }: WritingJob,
): Promise<boolean> {
  const { id: postId, organizationId, storyId } = post;
  const { answer: text, isFree } = await askWithinCap(
    {
      maxCostMicros: versionMaxCostMicros,
      phase: `content_write_${network}`,
      postId,
      productId,
      provider: "openrouter",
    },
    async (recordUsage) => {
      const others = { network, organizationId, postId, storyId };
      const [previousPosts, recentPosts] = await Promise.all([
        repositories.contentVersion.listTextsOfStory({
          ...others,
          limit: maxPostsShown.fromSameStory,
        }),
        repositories.contentVersion.listTextsOfOtherStories({
          ...others,
          limit: maxPostsShown.recent,
        }),
      ]);

      return writeText(
        network,
        { company, postId, previousPosts, recentPosts, speaker, startedAt, story },
        recordUsage,
      );
    },
  );

  await reportFailure(
    "content_version_save",
    async () => {
      const { contentVersion } = repositories;
      await (text === null
        ? contentVersion.failWriting({ networks: [network], postId, startedAt })
        : contentVersion.finishWriting({ network, postId, startedAt }, text));
    },
    { postId },
  );

  return isFree;
}

async function writeAll(
  post: ContentPostWithStory,
  networks: readonly ContentNetwork[],
  startedAt: Date,
): Promise<boolean> {
  const { organizationId, story } = post;
  const [product, campaigns, speaker] = await Promise.all([
    repositories.product.findByOrganizationId(organizationId),
    repositories.campaign.listByOrganizationId(organizationId),
    speakerOf(organizationId),
  ]);

  if (product === null) {
    return true;
  }

  const { description, id: productId, keyFeatures, name, offer } = product;
  const voice = campaigns.find(({ status }) => status === "active")?.voice ?? "";
  const { isFree: isArticleFree, text } = await readStory(story, { postId: post.id, productId });
  const job = {
    company: { description: description ?? "", keyFeatures, name, offer, voice },
    post,
    productId,
    speaker,
    startedAt,
    story: { ...story, text },
  };
  const versions = await Promise.all(networks.map(async (network) => writeVersion(network, job)));

  return isArticleFree && versions.every(Boolean);
}

export async function writeVersions(request: WritingRequest, userId: string): Promise<void> {
  const post = await repositories.contentPost.findById(request.postId);

  if (
    post === null ||
    !(await claimOnce(`content:writing:${writingIdOf(request)}`, time.ONE_DAY))
  ) {
    return;
  }

  let isFree = true;

  try {
    const networks = waitingNetworks(post, request);

    if (networks.length > 0 && (await mayWrite(post, userId))) {
      isFree = await writeAll(post, networks, request.startedAt);
    }
  } finally {
    await repositories.contentVersion.failWriting(request);

    if (isFree) {
      await returnWritingPlace(post.organizationId, request);
    }
  }
}
