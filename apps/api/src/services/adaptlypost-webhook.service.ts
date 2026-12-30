import { repositories } from "@huglead/db";
import * as z from "zod";
import { enqueue } from "../engine/enqueue.js";
import { reportMessage } from "../lib/error-reporting.js";
import { JsonTextSchema } from "../lib/json-text.js";

const ACCOUNT_SIGNED_OUT = "account.unauthorized";

const EventSchema = JsonTextSchema.pipe(z.looseObject({ event: z.string() }));

const AccountEventSchema = z.object({
  data: z.object({ account: z.object({ id: z.string().min(1) }) }),
});

export type AdaptlyPostEventOutcome = "taken" | "unreadable";

function unreadable(event: string): AdaptlyPostEventOutcome {
  reportMessage("An AdaptlyPost event can't be read", "error", { extra: { event } });
  return "unreadable";
}

export class AdaptlyPostWebhookService {
  public async take(rawBody: Uint8Array): Promise<AdaptlyPostEventOutcome> {
    const parsed = EventSchema.safeParse(new TextDecoder().decode(rawBody));

    if (!parsed.success) {
      return unreadable("unknown");
    }

    const { event } = parsed.data;

    if (event !== ACCOUNT_SIGNED_OUT) {
      return "taken";
    }

    const signedOut = AccountEventSchema.safeParse(parsed.data);

    if (!signedOut.success) {
      return unreadable(event);
    }

    const { id: adaptlyAccountId } = signedOut.data.data.account;
    const account = await repositories.contentAccount.findByAdaptlyAccountId(adaptlyAccountId);

    if (account !== null) {
      await enqueue({ type: "content.account", accountId: account.id });
    }

    return "taken";
  }
}
