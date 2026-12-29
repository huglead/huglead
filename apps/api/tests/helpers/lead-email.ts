import {
  type LeadMessage,
  type LeadStatus,
  type LeadWithContext,
  MessageChannel,
  prisma,
  repositories,
} from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import {
  type LeadConversationDto,
  type LeadConversationMessageDto,
  LeadConversationResponseSchema,
} from "@huglead/shared/dtos";
import type {
  AnswerLeadBody,
  MarkAnswerSentBody,
  PostLeadCommentBody,
  RequestLeadConnectionBody,
  SendLeadEmailBody,
  SendLeadMessageBody,
} from "@huglead/shared/validators";
import { vi } from "vitest";
import { createProduct } from "./campaign-product.js";
import { jobDelays, sentJobs, settleBackgroundWork } from "./cloudflare-workers.js";
import { type LeadSeed, seedLead, storedLead, written } from "./engine-leads.js";
import { deliverJobs } from "./engine-profile.js";
import type { OrganizationRoster } from "./organization-roster.js";
import type { sessionClient, SessionTestUser } from "./session-client.js";

export const ADDRESS = "tobin@example.com";
export const SUBJECT = "Your invoicing question";
export const TEXT = "Hi Tobin,\n\nsaw your post about invoices. Want to see how we do it?";

type LeadRef = Pick<LeadWithContext, "id" | "organizationId">;

type OrganizationId = Pick<OrganizationRoster, "organizationId">;

interface LeadEmailSeed {
  address?: string | null;
  status?: LeadStatus;
}

interface EmailAnswer {
  message: LeadConversationMessageDto | undefined;
  status: number;
}

interface Thread extends LeadConversationDto {
  status: number;
}

export async function seedReadyLead(
  { organizationId }: OrganizationId,
  seed: LeadSeed,
): Promise<LeadWithContext> {
  const { id } =
    (await repositories.product.findByOrganizationId(organizationId)) ??
    (await createProduct({
      organizationId,
      url: `https://${organizationId}.example`,
      name: "Acme",
      status: "ready",
      competitors: [],
      painPoints: [],
      exclusions: [],
    }));
  const lead = await seedLead(
    { campaignId: id, id, organizationId },
    { ...seed, lead: { status: "ready", ...seed.lead } },
  );
  await prisma.leadEvent.create({ data: { organizationId, leadId: lead.id, type: "ready" } });

  return lead;
}

export async function seedEmailLead(
  organization: OrganizationId,
  { address = ADDRESS, status = "ready" }: LeadEmailSeed = {},
): Promise<LeadWithContext> {
  return seedReadyLead(organization, {
    lead: { editedEmail: address, messages: { email: written(TEXT, SUBJECT) }, status },
  });
}

export function seenEmail(
  after: string | null = null,
  change: Partial<SendLeadEmailBody> = {},
): SendLeadEmailBody {
  return { address: ADDRESS, after, subject: SUBJECT, text: TEXT, ...change };
}

export function answerSeen(
  messages: readonly LeadConversationMessageDto[],
  text: string,
): AnswerLeadBody {
  const last = messages.at(-1);
  const alreadySent = messages.filter(
    (message) =>
      message.channel === last?.channel &&
      message.direction === "outgoing" &&
      message.kind === "answer" &&
      (message.state === "sent" || message.state === "bounced") &&
      message.text === text.trim(),
  );

  return { lastMessageId: last?.id ?? crypto.randomUUID(), sentBefore: alreadySent.length, text };
}

export async function storedMessage(
  leadId: string,
  channel: MessageChannel = MessageChannel.email,
): Promise<LeadMessage> {
  const message = await repositories.leadMessage.findFirstTo({ channel, leadId });

  if (message === null) {
    throw new Error("Nothing was pressed yet");
  }

  return message;
}

export async function timesContacted(leadId: string): Promise<number> {
  return prisma.leadEvent.count({ where: { leadId, type: "contacted" } });
}

export async function leadState(leadId: string) {
  const { sentChannel, sentText, status } = await storedLead(leadId);
  return { sentChannel, sentText, status };
}

export async function lookAfter(
  leadId: string,
  minutes: 1 | 5 | 15,
  channel?: MessageChannel,
): Promise<void> {
  await lookAfterPress(await storedMessage(leadId, channel), minutes);
}

export async function lookAfterPress(
  { occurredAt, pressId }: Pick<LeadMessage, "occurredAt" | "pressId">,
  minutes: 1 | 5 | 15,
): Promise<void> {
  const wait = minutes * time.ONE_MINUTE;
  vi.setSystemTime(occurredAt.getTime() + wait);
  await deliverJobs(
    sentJobs.filter(
      (job) =>
        job.type === "message.look" &&
        job.pressId === pressId &&
        jobDelays.get(job) === wait / time.ONE_SECOND,
    ),
  );
}

export function leadMessageClient(web: ReturnType<typeof sessionClient>) {
  const pathOf = ({ id, organizationId }: LeadRef) =>
    `/organizations/${organizationId}/leads/${id}`;

  const read = async (
    user: SessionTestUser,
    method: "GET" | "POST",
    path: string,
    body?:
      | AnswerLeadBody
      | MarkAnswerSentBody
      | PostLeadCommentBody
      | RequestLeadConnectionBody
      | SendLeadEmailBody
      | SendLeadMessageBody,
  ): Promise<Thread> => {
    const response = await web(user, method, path, body);
    await settleBackgroundWork();

    if (response.status !== httpStatus.OK) {
      return { answering: [], connection: null, messages: [], status: response.status };
    }

    const { data } = LeadConversationResponseSchema.parse(await response.json());
    return { ...data, status: response.status };
  };

  const ask = async (...request: Parameters<typeof read>): Promise<EmailAnswer> => {
    const { messages, status } = await read(...request);
    return { message: messages[0], status };
  };

  return {
    answer: async (user: SessionTestUser, lead: LeadRef, body: AnswerLeadBody) =>
      read(user, "POST", `${pathOf(lead)}/conversation/answers`, body),

    check: async (
      user: SessionTestUser,
      lead: LeadRef,
      channel: MessageChannel = MessageChannel.email,
    ) => ask(user, "POST", `${pathOf(lead)}/messages/${channel}/check`),

    comment: async (user: SessionTestUser, lead: LeadRef, seen: PostLeadCommentBody) =>
      ask(user, "POST", `${pathOf(lead)}/messages/reply/send`, seen),

    connect: async (user: SessionTestUser, lead: LeadRef, seen: RequestLeadConnectionBody) =>
      read(user, "POST", `${pathOf(lead)}/connection-request`, seen),

    conversation: async (user: SessionTestUser, lead: LeadRef) =>
      ask(user, "GET", `${pathOf(lead)}/conversation`),

    linkedin: async (user: SessionTestUser, lead: LeadRef) =>
      read(user, "GET", `${pathOf(lead)}/linkedin`),

    markAnswerSent: async (user: SessionTestUser, lead: LeadRef, body: MarkAnswerSentBody) =>
      read(user, "POST", `${pathOf(lead)}/conversation/answers/mark-sent`, body),

    message: async (user: SessionTestUser, lead: LeadRef, seen: SendLeadMessageBody) =>
      read(user, "POST", `${pathOf(lead)}/messages/direct/send`, seen),

    send: async (user: SessionTestUser, lead: LeadRef, seen = seenEmail()) =>
      ask(user, "POST", `${pathOf(lead)}/messages/email/send`, seen),

    thread: async (user: SessionTestUser, lead: LeadRef) =>
      read(user, "GET", `${pathOf(lead)}/conversation`),
  };
}
