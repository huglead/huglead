import {
  type Lead,
  type LeadStatus,
  type LeadWithContext,
  type MessageChannel,
  type Person,
  prisma,
  repositories,
  type Signal,
  type SignalGrade,
} from "@huglead/db";
import { randomUUID } from "node:crypto";
import { consumeEngineBatch } from "../../src/engine/consumer.js";
import { requestDraft } from "../../src/engine/drafting/draft-request.js";
import { sentJobs } from "./cloudflare-workers.js";
import { batchOf, delivery, outcomes } from "./engine-batch.js";
import { newSignal, type Subscriber } from "./engine-source.js";

export const TEMPLATES: Record<MessageChannel, Record<"instructions" | "text", string>> = {
  reply: {
    text: "Sounds like {signal}. We built something for that: {offer}. Want the short version?",
    instructions: "Casual, no link.",
  },
  direct: {
    text: "Hi {first_name}, saw {signal}. {offer}. Worth a look?",
    instructions: "Two sentences at most.",
  },
  email: {
    text: "Hi {first_name},\n\n{signal}. {offer}. Want to see how?",
    instructions: "Subject: their problem in a few words.",
  },
};

const ALL_CHANNELS: readonly MessageChannel[] = ["reply", "direct", "email"];

export interface LeadSeed {
  grade?: Partial<
    Pick<
      SignalGrade,
      "countedAt" | "gradedAt" | "intent" | "kind" | "leadId" | "queryId" | "score" | "whyNow"
    >
  >;
  lead?: Partial<Omit<Lead, "id" | "productId" | "organizationId">>;
  person?: Partial<Person>;
  signal?: Partial<Signal> | null;
}

export async function seedTemplates(
  { campaignId, id: productId, organizationId }: Subscriber,
  channels: readonly MessageChannel[] = ALL_CHANNELS,
): Promise<void> {
  await repositories.messageTemplate.createMissing(
    channels.map((channel) => ({
      ...TEMPLATES[channel],
      campaignId,
      channel,
      productId,
      organizationId,
    })),
  );
}

export async function seedLeads(
  { campaignId, id: productId, organizationId }: Subscriber,
  count: number,
  status: LeadStatus,
): Promise<void> {
  await prisma.lead.createMany({
    data: Array.from({ length: count }, () => ({
      organizationId,
      campaignId,
      productId,
      status,
      personKey: randomUUID(),
      topScore: 80,
      messages: {},
    })),
  });
}

export async function seedLead(
  { campaignId, id: productId, organizationId }: Subscriber,
  { grade, lead, person, signal = {} }: LeadSeed = {},
): Promise<LeadWithContext> {
  const key = randomUUID();
  const profileUrl = `https://reddit.com/user/robin-${key}`;
  const { id: topSignalId = null } =
    signal === null
      ? {}
      : await prisma.signal.create({
          data: {
            ...newSignal(key, { authorProfileUrl: profileUrl }),
            source: "reddit",
            ...signal,
          },
        });
  const { id: personId = null } =
    person === undefined
      ? {}
      : await prisma.person.create({
          data: {
            companyFoundAt: person.companyId == null ? null : new Date(),
            profileUrl,
            ...person,
          },
        });
  const { id } = await prisma.lead.create({
    data: {
      personKey: profileUrl,
      topScore: 80,
      messages: {},
      ...lead,
      personId,
      campaignId,
      productId,
      organizationId,
      topSignalId,
    },
  });

  if (topSignalId !== null) {
    await prisma.signalGrade.create({
      data: {
        score: 80,
        leadId: id,
        ...grade,
        campaignId,
        productId,
        signalId: topSignalId,
        organizationId,
      },
    });
  }

  return storedLead(id);
}

export function written(
  text: string,
  subject: string | null = null,
  templateVersion = 1,
): NonNullable<Lead["messages"][MessageChannel]> {
  return { subject, text, templateVersion };
}

export async function deliverDraft(leadId: string): Promise<ReturnType<typeof outcomes.get>> {
  const id = randomUUID();
  await consumeEngineBatch(batchOf(delivery(id, { type: "lead.draft", leadId })));

  return outcomes.get(id);
}

export async function openAndDraft(leadId: string): Promise<ReturnType<typeof outcomes.get>> {
  const jobsBefore = sentJobs.length;
  await requestDraft(await storedLead(leadId));
  sentJobs.splice(jobsBefore);

  return deliverDraft(leadId);
}

export async function storedLead(id: string): Promise<LeadWithContext> {
  const lead = await repositories.lead.findById(id);

  if (lead === null) {
    throw new Error(`Lead ${id} is gone`);
  }

  return lead;
}
