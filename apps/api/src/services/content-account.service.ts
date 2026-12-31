import { type ContentAccount, type ContentAccountOfOrganization, repositories } from "@huglead/db";
import { errors, httpStatus, routes } from "@huglead/shared/constants";
import type {
  ConfirmContentAccountBody,
  StartContentAccountBody,
} from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { warnOfManyAccounts } from "../engine/content-accounts/account-count.js";
import { claimAccount, type ClaimOutcome } from "../engine/content-accounts/claim-account.js";
import { deleteRemovedAccountsOf } from "../engine/content-accounts/removed-accounts.js";
import { enqueue } from "../engine/enqueue.js";
import {
  createLoginLink,
  isAdaptlyPostSetUp,
  isOnNetwork,
  listAccounts,
} from "../engine/vendors/adaptlypost.js";
import { env } from "../env.js";
import { runInBackground } from "../lib/background.js";

interface ContentMember {
  organizationId: string;
  userId: string;
}

interface StartInput extends ContentMember, StartContentAccountBody {
  organizationSlug: string;
}

interface ReturnAddress extends Pick<StartInput, "organizationSlug" | "storyId"> {
  state: string;
}

type ConfirmInput = ConfirmContentAccountBody & ContentMember;

function conflict(message: string = errors.CONFLICT): HTTPException {
  return new HTTPException(httpStatus.CONFLICT, { message });
}

function notFound(): HTTPException {
  return new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
}

function unavailable(cause?: unknown): HTTPException {
  return new HTTPException(httpStatus.SERVICE_UNAVAILABLE, {
    cause,
    message: errors.SERVICE_UNAVAILABLE,
  });
}

function returnUrlOf({ organizationSlug, state, storyId }: ReturnAddress): string {
  const url = new URL(routes.organizationFreeContent(organizationSlug), env.APP_URL);
  url.searchParams.set("state", state);

  if (storyId !== undefined) {
    url.searchParams.set("story", storyId);
  }

  return url.href;
}

function requireAdaptlyPost(): void {
  if (!isAdaptlyPostSetUp()) {
    throw unavailable();
  }
}

async function whenReachable<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    throw unavailable(err);
  }
}

export class ContentAccountService {
  public async start({
    network,
    organizationId,
    organizationSlug,
    storyId,
    userId,
  }: StartInput): Promise<string> {
    requireAdaptlyPost();
    const place = { network, organizationId };
    const connected = await repositories.contentAccount.findConnected(place);

    if (connected?.status === "active") {
      throw conflict();
    }

    return whenReachable(async () => {
      await deleteRemovedAccountsOf(place);

      const attemptedAt = new Date();
      const accounts = await listAccounts();
      runInBackground(warnOfManyAccounts(accounts.length), { phase: "content_many_accounts" });

      const known = accounts.filter((account) => isOnNetwork(account, network));
      const id = crypto.randomUUID();
      const state = crypto.randomUUID();
      const { token, url } = await createLoginLink({
        name: id,
        network,
        returnUrl: returnUrlOf({ organizationSlug, state, storyId }),
      });
      await repositories.contentAccount.createAttempt({
        attemptedAt,
        id,
        knownAccountIds: known.map((account) => account.id),
        linkToken: token,
        network,
        organizationId,
        state,
        userId,
      });

      return url;
    });
  }

  public async confirm({ accountId, organizationId, state, userId }: ConfirmInput): Promise<void> {
    requireAdaptlyPost();
    const attempt = await repositories.contentAccount.findByState(state);

    if (attempt?.organizationId !== organizationId || attempt.userId !== userId) {
      throw notFound();
    }

    const outcome = await whenReachable<ClaimOutcome>(async () =>
      claimAccount({ ...attempt, organizationId, userId }, accountId),
    );

    if (outcome !== "connected") {
      throw conflict(outcome === "again" ? errors.CONNECT_AGAIN : errors.CONFLICT);
    }
  }

  public async disconnect(account: ContentAccountOfOrganization): Promise<number> {
    const { network } = await this.findOnceConnected(account);
    await repositories.contentAccount.disconnect(account, new Date());

    return repositories.contentPost.countScheduledFor(network, account.organizationId);
  }

  public async restore(account: ContentAccountOfOrganization): Promise<void> {
    if (await repositories.contentAccount.restore(account, new Date())) {
      runInBackground(enqueue({ type: "content.account", accountId: account.id }), {
        phase: "content_account_look",
      });
    }

    const { connectedAt } = await this.findOnceConnected(account);

    if (connectedAt === null) {
      throw conflict();
    }
  }

  private async findOnceConnected(account: ContentAccountOfOrganization): Promise<ContentAccount> {
    const found = await repositories.contentAccount.findOfOrganization(account);

    if (found === null || (found.connectedAt === null && found.removedAt === null)) {
      throw notFound();
    }

    return found;
  }
}
