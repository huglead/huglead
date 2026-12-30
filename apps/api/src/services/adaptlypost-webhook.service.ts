import { repositories } from "@huglead/db";
import * as z from "zod";
import { enqueue } from "../engine/enqueue.js";
import { reportMessage } from "../lib/error-reporting.js";
import { JsonTextSchema } from "../lib/json-text.js";

const ACCOUNT_SIGNED_OUT = "account.unauthorized";
const POST_ENDED: ReadonlySet<string> = new Set([
  "post.published",
  "post.partially_failed",
  "post.failed",
]);

const EventSchema = JsonTextSchema.pipe(z.looseObject({ event: z.string() }));

const AccountEventSchema = z.object({
  data: z.object({ account: z.object({ id: z.string().min(1) }) }),
});

const PostEventSchema = z.object({
  data: z.object({ post: z.object({ id: z.string().min(1) }) }),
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

    if (event === ACCOUNT_SIGNED_OUT) {
      return this.takeSignedOut(event, parsed.data);
    }

    return POST_ENDED.has(event) ? this.takeEnded(event, parsed.data) : "taken";
  }

  private async takeSignedOut(event: string, body: unknown): Promise<AdaptlyPostEventOutcome> {
    const signedOut = AccountEventSchema.safeParse(body);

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

  private async takeEnded(event: string, body: unknown): Promise<AdaptlyPostEventOutcome> {
    const ended = PostEventSchema.safeParse(body);

    if (!ended.success) {
      return unreadable(event);
    }

    const { id: adaptlyPostId } = ended.data.data.post;
    const version = await repositories.contentVersion.findWithPost({ adaptlyPostId });

    if (version !== null) {
      await enqueue({ type: "content.look", versionId: version.id });
    }

    return "taken";
  }
}
