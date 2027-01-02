import type { Prisma, PrismaClient } from "@prisma/client";
import {
  seedLead,
  seedMember,
  seedOrganization,
  seedProduct,
  seedSubscription,
  seedUser,
} from "./d1-fixtures.js";
import { EMAIL_WITH_MESSAGE, VISIT } from "./sequence-fixtures.js";

export const NOW = new Date("2027-01-04T09:00:00.000Z");

export function minutesFromNow(minutes: number): Date {
  return new Date(NOW.getTime() + minutes * 60_000);
}

export async function seedAccount(
  client: PrismaClient,
  id: string,
  owner: Pick<Prisma.SendingAccountUncheckedCreateInput, "organizationId" | "userId">,
  data: Partial<Prisma.SendingAccountUncheckedCreateInput> = {},
): Promise<void> {
  await client.sendingAccount.create({
    data: {
      id,
      attemptedAt: NOW,
      connectedAt: NOW,
      kind: "linkedin",
      providerUserId: "me_1",
      state: `state_${id}`,
      unipileAccountId: `acc_${id}`,
      ...owner,
      ...data,
    },
  });
}

export async function seedRunning(
  client: PrismaClient,
  number: string,
  data: Partial<Prisma.CampaignSequenceUncheckedCreateInput> = {},
): Promise<{ campaignId: string; changeId: string }> {
  const organizationId = `o_${number}`;
  const campaignId = `p_${number}`;
  const userId = `u_${number}`;
  await seedOrganization(client, organizationId);
  await seedSubscription(client, organizationId);
  await seedUser(client, userId);
  await seedMember(client, organizationId, userId, "owner");
  await seedProduct(client, campaignId, organizationId, { status: "ready" });
  await seedAccount(client, `a_${number}`, { organizationId, userId });
  const { id: changeId } = await client.sequenceChange.create({
    data: { campaignId, steps: [VISIT, EMAIL_WITH_MESSAGE], template: "warm" },
  });
  await client.campaignSequence.create({
    data: {
      campaignId,
      changeId,
      senderId: userId,
      startedAt: NOW,
      status: "running",
      timeZone: "Europe/Berlin",
      ...data,
    },
  });

  return { campaignId, changeId };
}

export async function seedReady(
  client: PrismaClient,
  id: string,
  data: Partial<Prisma.LeadUncheckedCreateInput> = {},
): Promise<void> {
  const owner = { organizationId: "o_1", productId: "p_1" };
  await seedLead(client, id, owner, { status: "ready", ...data });
}

export async function seedAtStep(
  client: PrismaClient,
  leadId: string,
  data: Partial<Prisma.LeadStepUncheckedCreateInput> = {},
): Promise<string> {
  const campaignId = "p_1";
  const step = { stepId: VISIT.id, type: "visit", ...data } as const;
  await seedReady(client, leadId);
  await client.sequenceLead.create({
    data: { campaignId, enteredAt: NOW, leadId, stepId: step.stepId },
  });
  const { id } = await client.leadStep.create({
    data: {
      id: `s_${leadId}`,
      arrivedAt: NOW,
      campaignId,
      dueAt: NOW,
      handedOutAt: NOW,
      leadId,
      waitsUntil: NOW,
      ...step,
    },
  });

  return id;
}

export async function moveToSecondCampaign(client: PrismaClient, leadId: string): Promise<void> {
  const { id: campaignId } = await client.campaign.create({
    data: { id: "c_2", name: "Second", organizationId: "o_1", productId: "p_1" },
  });
  await client.lead.update({ where: { id: leadId }, data: { campaignId } });
}

export async function seedMessageTo(
  client: PrismaClient,
  leadId: string,
  data: Partial<Prisma.LeadMessageUncheckedCreateInput> = {},
): Promise<void> {
  await client.leadMessage.create({
    data: {
      channel: "direct",
      direction: "outgoing",
      kind: "first",
      leadId,
      occurredAt: NOW,
      organizationId: "o_1",
      pressId: `press_${leadId}`,
      sendTo: `https://linkedin.com/in/${leadId}`,
      sendingAccountId: "a_1",
      state: "sent",
      text: "",
      ...data,
    },
  });
}
