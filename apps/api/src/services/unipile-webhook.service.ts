import { LeadMessageFailure, repositories } from "@huglead/db";
import * as z from "zod";
import { enqueue } from "../engine/enqueue.js";
import { bouncedMessageOf } from "../engine/sending/bounced.js";
import {
  answerSearchOf,
  NewEmailPayloadSchema,
  receivedJobOf,
} from "../engine/sending/new-email.js";
import { NewMessagePayloadSchema, receivedMessageJobOf } from "../engine/sending/new-message.js";
import { takeAcceptance } from "../engine/sequences/answers.js";
import { reportMessage } from "../lib/error-reporting.js";
import { JsonTextSchema } from "../lib/json-text.js";

const ACCOUNT_ADDED = "account.add";
const ACCOUNT_REMOVED = "account.remove";
const ACCOUNT_CHANGED = /^account\.(?:reconnect|locked|unlocked|status\..+)$/;
const EMAIL_ARRIVED = "email.new";
const EMAIL_BOUNCED = "email.new.bounce";
const MESSAGE_ARRIVED = "message.new";
const RELATION_ADDED = "relation.new";

const WRONG_ADDRESS: ReadonlySet<string> = new Set([
  "mailbox_name_not_allowed",
  "no_such_recipient",
  "user_not_local",
]);

const AccountIdSchema = z.string().min(1);

const EventSchema = JsonTextSchema.pipe(z.looseObject({ type: z.string() }));

const AccountAddedSchema = z.object({
  payload: z.object({
    account: z.object({ id: AccountIdSchema }),
    state: z.string().nullish(),
  }),
});

const AccountRemovedSchema = z.object({
  payload: z.object({ account: z.object({ id: AccountIdSchema }) }),
});

const AccountChangedSchema = z.object({ account_id: AccountIdSchema });

const EmailBouncedSchema = z.object({
  account_id: AccountIdSchema,
  payload: z.object({
    addresses: z.string().nullish().catch(null),
    email_id: z.string().nullish().catch(null),
    type: z.string().nullish().catch(null),
  }),
});

const EmailArrivedSchema = z.object({
  account_id: AccountIdSchema,
  account_name: z.string().nullish().catch(null),
  payload: NewEmailPayloadSchema,
});

const MessageArrivedSchema = z.object({
  account_id: AccountIdSchema,
  payload: NewMessagePayloadSchema,
});

const RelationAddedSchema = z.object({
  account_id: AccountIdSchema,
  payload: z.object({ user: z.object({ id: z.string().trim().min(1) }) }),
});

type ArrivedEmail = z.infer<typeof EmailArrivedSchema>;
type BouncedEmail = z.infer<typeof EmailBouncedSchema>;

export type EventOutcome = "taken" | "unreadable";

async function takeAddedAccount(unipileAccountId: string, state: string): Promise<void> {
  const attempt = await repositories.sendingAccount.findByState(state);

  if (attempt !== null) {
    await enqueue({ type: "sending.added", sendingAccountId: attempt.id, unipileAccountId });
  }
}

async function takeChangedAccount(unipileAccountId: string): Promise<void> {
  const account = await repositories.sendingAccount.findByUnipileAccountId(unipileAccountId);

  if (account !== null) {
    await enqueue({ type: "sending.look", sendingAccountId: account.id });
  }
}

async function takeBouncedEmail({ account_id, payload }: BouncedEmail): Promise<void> {
  const message = await bouncedMessageOf({
    addresses: (payload.addresses ?? "").split(","),
    messageId: payload.email_id ?? "",
    unipileAccountId: account_id,
  });

  if (message !== null) {
    const { id: leadMessageId, pressId } = message;
    const failure = WRONG_ADDRESS.has(payload.type ?? "")
      ? LeadMessageFailure.wrong_address
      : LeadMessageFailure.came_back;
    await enqueue({ type: "message.bounced", failure, leadMessageId, pressId });
  }
}

async function takeArrivedEmail({
  account_id: unipileAccountId,
  account_name: accountName,
  payload,
}: ArrivedEmail): Promise<void> {
  const ours = await repositories.leadMessage.listAnswerable({
    ...answerSearchOf(payload),
    unipileAccountId,
  });
  const job = receivedJobOf({ ...payload, accountName: accountName ?? null }, ours);

  if (job !== null) {
    await enqueue(job);
  }
}

async function takeArrivedMessage({
  account_id: unipileAccountId,
  payload,
}: z.infer<typeof MessageArrivedSchema>): Promise<void> {
  const job = await receivedMessageJobOf(unipileAccountId, payload);

  if (job !== null) {
    await enqueue(job);
  }
}

function unreadable(type: string): EventOutcome {
  reportMessage("A Unipile event can't be read", "error", { extra: { type } });
  return "unreadable";
}

export class UnipileWebhookService {
  public async take(rawBody: Uint8Array): Promise<EventOutcome> {
    const event = EventSchema.safeParse(new TextDecoder().decode(rawBody));

    if (!event.success) {
      return unreadable("unknown");
    }

    const { type } = event.data;

    if (type === ACCOUNT_ADDED) {
      const added = AccountAddedSchema.safeParse(event.data);

      if (!added.success) {
        return unreadable(type);
      }

      const { account, state } = added.data.payload;

      if (state) {
        await takeAddedAccount(account.id, state);
      }
    } else if (type === ACCOUNT_REMOVED) {
      const removed = AccountRemovedSchema.safeParse(event.data);

      if (!removed.success) {
        return unreadable(type);
      }

      await repositories.sendingAccount.forgetAccount(removed.data.payload.account.id, new Date());
    } else if (ACCOUNT_CHANGED.test(type)) {
      const changed = AccountChangedSchema.safeParse(event.data);

      if (!changed.success) {
        return unreadable(type);
      }

      await takeChangedAccount(changed.data.account_id);
    } else if (type === EMAIL_BOUNCED) {
      const bounced = EmailBouncedSchema.safeParse(event.data);

      if (!bounced.success) {
        return unreadable(type);
      }

      await takeBouncedEmail(bounced.data);
    } else if (type === EMAIL_ARRIVED) {
      const arrived = EmailArrivedSchema.safeParse(event.data);

      if (!arrived.success) {
        return unreadable(type);
      }

      await takeArrivedEmail(arrived.data);
    } else if (type === MESSAGE_ARRIVED) {
      const arrived = MessageArrivedSchema.safeParse(event.data);

      if (!arrived.success) {
        return unreadable(type);
      }

      await takeArrivedMessage(arrived.data);
    } else if (type === RELATION_ADDED) {
      const added = RelationAddedSchema.safeParse(event.data);

      if (!added.success) {
        return unreadable(type);
      }

      const personId = added.data.payload.user.id;
      const invited = { personId, unipileAccountId: added.data.account_id };
      await repositories.leadConnection.accept({ ...invited, acceptedAt: new Date() });
      await takeAcceptance(invited);
    }

    return "taken";
  }
}
