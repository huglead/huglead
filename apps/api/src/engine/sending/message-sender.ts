import type {
  AccountAtUnipile,
  LeadMessage,
  OutgoingMessage,
  ProviderIds,
  SendingAccountKind,
  SentFacts,
} from "@huglead/db";

export type SendingFrom = Pick<
  AccountAtUnipile,
  "id" | "keepsSentMail" | "provider" | "unipileAccountId"
>;

export type LostMessage = OutgoingMessage & Pick<LeadMessage, "personId" | "threadId">;

export interface MessageSearch {
  isTaken: (facts: SentFacts) => Promise<boolean>;
  since: Date;
}

export interface MessageSender {
  accountKind: SendingAccountKind;
  complete?: (account: SendingFrom, facts: SentFacts) => Promise<SentFacts | null>;
  dailyLimit: { count: number; name: string };
  find: (
    account: SendingFrom,
    message: LostMessage,
    search: MessageSearch,
  ) => Promise<SentFacts | null>;
  send: (
    account: SendingFrom,
    message: OutgoingMessage,
    repliesTo: ProviderIds | null,
  ) => Promise<SentFacts>;
}
