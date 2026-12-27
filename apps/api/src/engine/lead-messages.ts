import {
  type Company,
  type Lead,
  type LeadStatus,
  type LeadWithContext,
  MessageChannel,
  type Product,
} from "@huglead/db";
import type { TemplateIssueDto } from "@huglead/shared/dtos";
import { leadChannels } from "./drafting/channels.js";
import { type OwnTemplate, ownTemplateOf } from "./drafting/own-template.js";
import { type TemplateMessage, templateMessagesOf } from "./drafting/template-messages.js";
import { containsPhrase, textTerms } from "./fingerprint.js";
import { authorOf, shownCompaniesOf, shownPersonOf } from "./lead-facts.js";
import { personNameOf } from "./person-name.js";
import { isCompanyKey } from "./person.js";

type DraftChange = Partial<
  Pick<Lead, "channel" | "channelReason" | "draftFailedAt" | "draftRequestedAt" | "messages">
>;

export interface ChannelMessage {
  channel: MessageChannel;
  sendTo: string | null;
  subject: string | null;
  templateVersion: number | null;
  text: string;
}

export interface MessagesInUse {
  bestChannel: MessageChannel | null;
  isDisclosureAdded: boolean;
  issue: TemplateIssueDto | null;
  messages: ChannelMessage[];
}

const BEFORE_MESSAGES: ReadonlySet<LeadStatus> = new Set(["new", "hidden"]);
const USED: ReadonlySet<LeadStatus> = new Set(["contacted", "replied", "meeting", "won"]);

function addressesOf(lead: LeadWithContext): Map<MessageChannel, string | null> {
  return new Map(leadChannels(lead).map(({ channel, sendTo }) => [channel, sendTo]));
}

/** What a message can call the person behind a lead, in the form that words are compared in. */
function namesOf(lead: LeadWithContext): string[] {
  const name = shownPersonOf(lead).name ?? authorOf(lead)?.authorName ?? null;
  const names = [name, personNameOf(name).first];

  return names.flatMap((known) => (known === null ? [] : textTerms(known).join(" ")));
}

function foundPersonIdOf({ contactPersonId, personId, personKey }: LeadWithContext) {
  return contactPersonId ?? (isCompanyKey(personKey) ? personId : null);
}

/**
 * What stays of the drafts when who is behind a lead changes. A message that names the person who
 * is gone or goes to their address is dropped, and so is every unsent email to somebody who was
 * found, because it was written for them alone. The channel that was chosen for it goes too.
 */
export function draftsAfter(before: LeadWithContext, after: LeadWithContext): DraftChange {
  const newNames = namesOf(after);
  const oldNames = namesOf(before).filter((name) => !newNames.includes(name));
  const foundBefore = foundPersonIdOf(before);
  const isSomeoneNew = foundBefore !== foundPersonIdOf(after);

  if (oldNames.length === 0 && !isSomeoneNew) {
    return {};
  }

  const [oldAddresses, newAddresses] = [addressesOf(before), addressesOf(after)];
  const isForThem = (channel: MessageChannel, text: string) => {
    const terms = textTerms(text);
    const oldAddress = oldAddresses.get(channel) ?? null;
    const isAddressGone = oldAddress !== null && oldAddress !== newAddresses.get(channel);
    const isTheirEmail = channel === MessageChannel.email && foundBefore !== null;

    return (
      oldNames.some((name) => containsPhrase(terms, name.split(" "))) ||
      (isSomeoneNew && (isAddressGone || isTheirEmail))
    );
  };
  const dropped = Object.values(MessageChannel).filter((channel) => {
    const message = before.messages[channel];
    return (
      message !== undefined && channel !== before.sentChannel && isForThem(channel, message.text)
    );
  });
  const kept = Object.entries(before.messages).filter(
    ([channel]) => !dropped.some((gone) => gone === channel),
  );

  return {
    draftFailedAt: null,
    draftRequestedAt: null,
    ...(dropped.length > 0 && { messages: Object.fromEntries(kept) }),
    ...(dropped.some((channel) => channel === before.channel) && {
      channel: null,
      channelReason: null,
    }),
  };
}

export function storedMessagesOf(lead: LeadWithContext): ChannelMessage[] {
  const addresses = addressesOf(lead);
  const bestFirst = Object.values(MessageChannel).toSorted(
    (left, right) => Number(right === lead.channel) - Number(left === lead.channel),
  );

  return bestFirst.flatMap((channel) => {
    const message = lead.messages[channel];
    return message === undefined
      ? []
      : [{ ...message, channel, sendTo: addresses.get(channel) ?? null }];
  });
}

export function isUsed({
  sentChannel,
  status,
}: Pick<LeadWithContext, "sentChannel" | "status">): boolean {
  return sentChannel !== null || USED.has(status);
}

function sentMessageOf(
  lead: LeadWithContext,
  written: readonly TemplateMessage[],
): ChannelMessage[] {
  const { messages, sentChannel, sentText } = lead;

  if (sentChannel === null || sentText === null) {
    return [];
  }

  const known = [
    messages[sentChannel],
    written.find(({ channel }) => channel === sentChannel),
  ].find((message) => message?.text === sentText);

  return [
    {
      channel: sentChannel,
      sendTo: addressesOf(lead).get(sentChannel) ?? null,
      subject: known?.subject ?? null,
      templateVersion: null,
      text: sentText,
    },
  ];
}

export function messagesInUse(
  lead: LeadWithContext,
  company: Pick<Company, "name"> | undefined,
  template: OwnTemplate | null,
): MessagesInUse {
  if (template === null) {
    return {
      bestChannel: lead.channel,
      isDisclosureAdded: false,
      issue: null,
      messages: storedMessagesOf(lead),
    };
  }

  if (BEFORE_MESSAGES.has(lead.status) || (isUsed(lead) && lead.sentText === null)) {
    return { bestChannel: null, isDisclosureAdded: false, issue: null, messages: [] };
  }

  const {
    isDisclosureAdded,
    issue,
    messages: written,
  } = templateMessagesOf(lead, company, template);
  const unsent = written
    .filter(({ channel }) => channel !== lead.sentChannel)
    .map((message) => ({ ...message, templateVersion: null }));

  return {
    bestChannel: written[0]?.channel ?? null,
    isDisclosureAdded,
    issue,
    messages: [...sentMessageOf(lead, written), ...unsent],
  };
}

export async function messagesInUseOf(
  leads: readonly LeadWithContext[],
  product: Product | null,
): Promise<(lead: LeadWithContext) => MessagesInUse> {
  const template = await ownTemplateOf(product);
  const companies = template === null ? null : await shownCompaniesOf(leads);

  return (lead) => messagesInUse(lead, companies?.get(lead.id), template);
}
