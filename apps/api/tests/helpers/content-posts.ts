import {
  type ContentNetwork,
  type ContentPost,
  type NewsStory,
  type Prisma,
  prisma,
} from "@huglead/db";
import { randomUUID } from "node:crypto";
import type { FakeAdaptlyAccount, FakeAdaptlyPost } from "./fake-adaptlypost.js";
import type { OrganizationRoster } from "./organization-roster.js";

type VersionTexts = Partial<Record<ContentNetwork, string | null>>;

export async function seedStory(
  organizationId: string,
  data: Partial<Prisma.NewsStoryUncheckedCreateInput> = {},
): Promise<NewsStory> {
  const now = new Date();
  const vendorStoryId = randomUUID();

  return prisma.newsStory.create({
    data: {
      fetchedAt: now,
      organizationId,
      publishedAt: now,
      publisher: "The Ledger",
      rank: 1,
      summary: "A village has voted to keep its church clock four minutes wrong.",
      title: "Village keeps its clock wrong",
      url: `https://ledger.example/${vendorStoryId}`,
      vendorStoryId,
      ...data,
    },
  });
}

export async function seedPost(
  organizationId: string,
  texts: VersionTexts,
  data: Partial<Prisma.ContentPostUncheckedCreateInput> = {},
): Promise<ContentPost> {
  const now = new Date();
  const storyId = data.storyId ?? (await seedStory(organizationId)).id;
  const post = await prisma.contentPost.create({
    data: { createdAt: now, organizationId, scheduledAt: now, ...data, storyId },
  });

  await prisma.contentVersion.createMany({
    data: Object.entries(texts).map(([network, text]) => ({
      network: network === "x" ? "x" : "linkedin",
      postId: post.id,
      text: text ?? "",
      writing: text === null ? "writing" : "ready",
      writingStartedAt: now,
    })),
  });

  return post;
}

export async function connectNetwork(
  { member, organizationId }: Pick<OrganizationRoster, "member" | "organizationId">,
  network: ContentNetwork,
  adaptlyAccountId: string = randomUUID(),
): Promise<void> {
  const now = new Date();

  await prisma.contentAccount.create({
    data: {
      adaptlyAccountId,
      attemptedAt: now,
      connectedAt: now,
      knownAccountIds: [],
      linkToken: randomUUID(),
      network,
      organizationId,
      state: randomUUID(),
      userId: member.id,
    },
  });
}

export async function connectAtFake(
  adaptlyPost: FakeAdaptlyPost,
  organization: Pick<OrganizationRoster, "member" | "organizationId">,
  network: ContentNetwork,
): Promise<FakeAdaptlyAccount> {
  const account = adaptlyPost.addAccount(network === "x" ? "TWITTER" : "LINKEDIN");
  await connectNetwork(organization, network, account.id);

  return account;
}
