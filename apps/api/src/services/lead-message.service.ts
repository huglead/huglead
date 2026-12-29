import {
  type LeadMessage,
  LeadMessageFailure,
  LeadMessageState,
  type LeadWithContext,
  MessageChannel,
  repositories,
  SendingAccountKind,
  SendingAccountStatus,
} from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type { LeadConversationDto, LeadConversationMessageDto } from "@huglead/shared/dtos";
import type { SendLeadEmailBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { messagesInUseOf } from "../engine/lead-messages.js";
import { canLookUp, currentStateOf, settleByLooking } from "../engine/sending/look-up.js";
import { press } from "../engine/sending/press.js";

const FAILURE_SHOWN_MS = time.ONE_HOUR;

export interface LeadViewer {
  leadId: string;
  organizationId: string;
  userId: string;
}

function shownFailureOf(
  { failure, occurredAt, sendingAccount }: LeadMessage,
  { userId }: LeadViewer,
  now: Date,
): LeadConversationMessageDto["failure"] {
  const isOld = now.getTime() - occurredAt.getTime() >= FAILURE_SHOWN_MS;

  if (
    failure === LeadMessageFailure.signed_out ||
    sendingAccount?.userId !== userId ||
    (isOld && failure !== LeadMessageFailure.refused)
  ) {
    return null;
  }

  return failure;
}

function toMessageDto(
  message: LeadMessage,
  viewer: LeadViewer,
  now: Date,
): LeadConversationMessageDto {
  const { channel, pressId, sendTo, subject, text } = message;

  return {
    channel,
    subject,
    text,
    sendTo,
    state: currentStateOf(message, now),
    failure: shownFailureOf(message, viewer, now),
    pressId,
    canCheck: canLookUp(message, viewer.userId),
  };
}

async function assertUnchanged(
  lead: LeadWithContext,
  { address, subject, text }: SendLeadEmailBody,
): Promise<void> {
  const product = await repositories.product.findById(lead.productId);
  const { messages } = (await messagesInUseOf([lead], product))(lead);
  const email = messages.find(({ channel }) => channel === MessageChannel.email);

  if (email?.sendTo !== address || email.subject !== subject || email.text !== text) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.MESSAGE_CHANGED });
  }
}

async function mayPressAgain(previous: LeadMessage | null, userId: string): Promise<boolean> {
  if (previous?.state !== LeadMessageState.not_found) {
    return true;
  }

  return (
    canLookUp(previous, userId) && (await settleByLooking(previous)) === LeadMessageState.not_found
  );
}

export class LeadMessageService {
  public async conversation(viewer: LeadViewer): Promise<LeadConversationDto> {
    await this.storedLead(viewer);
    return this.messagesFor(viewer);
  }

  public async sendEmail(
    viewer: LeadViewer,
    seen: SendLeadEmailBody,
  ): Promise<LeadConversationDto> {
    const { leadId, organizationId, userId } = viewer;
    const channel = MessageChannel.email;
    const lead = await this.storedLead(viewer);
    const [previous, account] = await Promise.all([
      repositories.leadMessage.findFirstTo({ channel, leadId }),
      repositories.sendingAccount.findConnected({
        kind: SendingAccountKind.email,
        organizationId,
        userId,
      }),
    ]);

    if (
      account?.status === SendingAccountStatus.running &&
      (previous?.pressId ?? null) === seen.after
    ) {
      await assertUnchanged(lead, seen);

      if (await mayPressAgain(previous, userId)) {
        const { address: sendTo, after, subject, text } = seen;
        const id = previous?.id ?? crypto.randomUUID();
        const pressId = crypto.randomUUID();
        const message = { channel, id, leadId, organizationId, pressId, sendTo, subject, text };
        await press({ account, after, message, userId });
      }
    }

    return this.messagesFor(viewer);
  }

  public async checkEmail(viewer: LeadViewer): Promise<LeadConversationDto> {
    const { leadId, userId } = viewer;
    await this.storedLead(viewer);
    const message = await repositories.leadMessage.findFirstTo({
      channel: MessageChannel.email,
      leadId,
    });

    if (
      message !== null &&
      currentStateOf(message, new Date()) === LeadMessageState.unchecked &&
      canLookUp(message, userId)
    ) {
      await settleByLooking(message);
    }

    return this.messagesFor(viewer);
  }

  private async messagesFor(viewer: LeadViewer): Promise<LeadConversationDto> {
    const messages = await repositories.leadMessage.listByLead(viewer);
    const now = new Date();

    return { messages: messages.map((message) => toMessageDto(message, viewer, now)) };
  }

  private async storedLead({ leadId, organizationId }: LeadViewer): Promise<LeadWithContext> {
    const lead = await repositories.lead.findByIdAndOrganizationId(leadId, organizationId);

    if (lead === null) {
      throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
    }

    return lead;
  }
}
