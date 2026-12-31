import {
  type LeadStep,
  prisma,
  repositories,
  type SendingAccountStatus,
  type SequenceStatus,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { SequenceDto, SequenceStep } from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { env } from "../../src/env.js";
import { sequenceService, unipileWebhookService } from "../../src/services/index.js";
import { createProduct } from "./campaign-product.js";
import { sentJobs, settleBackgroundWork } from "./cloudflare-workers.js";
import { serveDurableObjects } from "./durable-objects.js";
import { EngineClock, type EngineClockOptions } from "./engine-clock.js";
import type { FakePerson } from "./fake-linkedin.js";
import type { FakeUnipile } from "./fake-unipile.js";
import { type LinkedinLead, seedLinkedinLead } from "./lead-linkedin.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "./organization-roster.js";
import { connectAccount } from "./send-world.js";
import { setUpSending } from "./sending.js";

export const NOON = new Date("2026-12-28T12:00:00.000Z");
export const SEQUENCE_FLAGS = ["campaign-sequence", "send-from-huglead"];

export const actions = ["visit", "follow", "like", "connect", "withdraw"] as const;

export type SequenceAction = (typeof actions)[number];

interface DoneAct {
  at: number;
  personId: string;
}

export interface SequenceOfCampaign {
  campaignId: string;
  organizationId: string;
  userId: string;
}

/** An organization whose admin has LinkedIn, and a campaign without a sequence. */
export interface SequenceWorld {
  accountId: string;
  campaign: SequenceOfCampaign;
  clock: EngineClock;
  organization: OrganizationRoster;
  unipile: FakeUnipile;
}

export async function seedCampaign({
  admin,
  organizationId,
}: Pick<OrganizationRoster, "admin" | "organizationId">): Promise<SequenceOfCampaign> {
  const { id: campaignId } = await createProduct({
    organizationId,
    url: `https://${organizationId}.example`,
    name: "Acme",
    status: "ready",
    competitors: [],
    painPoints: [],
    exclusions: [],
  });

  return { campaignId, organizationId, userId: admin.id };
}

export async function openSequenceWorld(options?: EngineClockOptions): Promise<SequenceWorld> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOON);
  vi.spyOn(console, "log").mockReturnValue(undefined);
  serveDurableObjects();
  sentJobs.length = 0;
  const unipile = setUpSending();
  env.FEATURE_FLAGS_ON = SEQUENCE_FLAGS;
  const organization = await seedPaidOrganization();
  const { admin: member } = organization;
  const accountId = await connectAccount(unipile, { ...organization, member }, "linkedin");

  return {
    accountId,
    campaign: await seedCampaign(organization),
    clock: new EngineClock(options),
    organization,
    unipile,
  };
}

/** Another organization connected the same LinkedIn account. */
export async function shareAccount(from: SequenceWorld, to: SequenceWorld): Promise<void> {
  const { providerUserId } = await prisma.sendingAccount.findFirstOrThrow({
    where: { unipileAccountId: from.accountId },
  });
  await prisma.sendingAccount.updateMany({
    where: { unipileAccountId: to.accountId },
    data: { providerUserId },
  });
}

export async function closeSequenceWorld(): Promise<void> {
  await settleBackgroundWork();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await removeSeededOrganizations();
}

/** Somebody on LinkedIn with a post of their own, whom Huglead found as a lead. */
export async function bringLead(
  { organization, unipile }: Pick<SequenceWorld, "organization" | "unipile">,
  change: Parameters<typeof seedLinkedinLead>[2] = {},
): Promise<LinkedinLead> {
  const to = await seedLinkedinLead(unipile, organization, change);
  unipile.posts.publish(`activity:${randomUUID()}`, { authorId: to.person.id });

  return to;
}

export async function startSequence(
  { campaign }: Pick<SequenceWorld, "campaign">,
  steps: readonly SequenceStep[],
): Promise<SequenceDto> {
  await sequenceService.pick({ ...campaign, template: "blank", version: 0 });
  await sequenceService.change({ ...campaign, steps: [...steps], version: 1 });

  return sequenceService.start({ ...campaign, timeZone: "Europe/Berlin", version: 2 });
}

/** Starts steps with words too, which nobody can start before their words can be written. */
export async function startWithWords(
  { campaign }: Pick<SequenceWorld, "campaign">,
  steps: readonly SequenceStep[],
): Promise<void> {
  const { campaignId, userId: senderId } = campaign;
  await sequenceService.pick({ ...campaign, template: "blank", version: 0 });
  await sequenceService.change({ ...campaign, steps: [...steps], version: 1 });
  await repositories.campaignSequence.start({
    campaignId,
    senderId,
    startedAt: new Date(),
    timeZone: "Europe/Berlin",
    version: 2,
  });
}

export async function switchSequence(
  { campaign }: Pick<SequenceWorld, "campaign">,
  status: Exclude<SequenceStatus, "draft">,
): Promise<SequenceDto> {
  return sequenceService.switchTo({ ...campaign, status });
}

export async function setAccountStatus(
  { accountId, organization: { organizationId } }: SequenceWorld,
  status: SendingAccountStatus,
): Promise<void> {
  await prisma.sendingAccount.updateMany({
    where: { organizationId, unipileAccountId: accountId },
    data: { status },
  });
}

export function actsOf(
  { linkedin, posts }: Pick<FakeUnipile, "linkedin" | "posts">,
  action: SequenceAction,
): DoneAct[] {
  switch (action) {
    case "connect":
      return linkedin.requests;
    case "follow":
      return linkedin.follows;
    case "like":
      return posts.likes.map(({ at, postId }) => ({ at, personId: posts.authorOf(postId) }));
    case "visit":
      return linkedin.visits;
    case "withdraw":
      return linkedin.withdrawals;
  }
}

export function actsOn(
  { unipile }: Pick<SequenceWorld, "unipile">,
  { id }: Pick<FakePerson, "id">,
): SequenceAction[] {
  return actions
    .flatMap((action) =>
      actsOf(unipile, action)
        .filter(({ personId }) => personId === id)
        .map(({ at }) => ({ action, at })),
    )
    .toSorted((one, other) => one.at - other.at)
    .map(({ action }) => action);
}

export function loseNextAnswer(
  { unipile: { linkedin, posts } }: Pick<SequenceWorld, "unipile">,
  action: SequenceAction,
  answer: () => Promise<Response>,
): void {
  (action === "like" ? posts : linkedin).loseNextAnswer(answer);
}

export async function stepOf(
  { lead }: Pick<LinkedinLead, "lead">,
  stepId: string,
): Promise<LeadStep> {
  const { id } = await prisma.leadStep.findUniqueOrThrow({
    where: { leadId_stepId: { leadId: lead.id, stepId } },
  });
  const step = await repositories.leadStep.findById(id);

  if (step === null) {
    throw new Error("The step is gone");
  }

  return step;
}

export async function placeOf({ lead }: Pick<LinkedinLead, "lead">) {
  return prisma.sequenceLead.findUnique({
    where: { leadId: lead.id },
    select: { endLine: true, outcome: true, stepId: true },
  });
}

export async function acceptInvitation(
  { accountId, unipile }: Pick<SequenceWorld, "accountId" | "unipile">,
  { person }: Pick<LinkedinLead, "person">,
): Promise<void> {
  const { body } = unipile.connect(accountId, person);
  await unipileWebhookService.take(new TextEncoder().encode(body));
}

export function mostInADay(acts: readonly Pick<DoneAct, "at">[]): number {
  return Math.max(
    0,
    ...acts.map(
      ({ at: from }) => acts.filter(({ at }) => at >= from && at < from + time.ONE_DAY).length,
    ),
  );
}
