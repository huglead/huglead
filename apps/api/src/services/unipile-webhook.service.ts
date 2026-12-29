import { repositories } from "@huglead/db";
import * as z from "zod";
import { enqueue } from "../engine/enqueue.js";
import { reportMessage } from "../lib/error-reporting.js";
import { JsonTextSchema } from "../lib/json-text.js";

const ACCOUNT_ADDED = "account.add";
const ACCOUNT_REMOVED = "account.remove";
const ACCOUNT_CHANGED = /^account\.(?:reconnect|locked|unlocked|status\..+)$/;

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
    }

    return "taken";
  }
}
