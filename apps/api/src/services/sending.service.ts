import { repositories, type SendingAccount, type SendingAccountKind } from "@huglead/db";
import { campaignQueryParams, errors, httpStatus, routes } from "@huglead/shared/constants";
import type { AcceptedLeadDto, SendingAccountDto } from "@huglead/shared/dtos";
import type { ConfirmSendingConnectionBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { leadTitleOf } from "../engine/lead-facts.js";
import { reportFailure } from "../engine/report-failure.js";
import { connectIfProven, openAttemptsSince } from "../engine/sending/attempts.js";
import { profileAddressOf } from "../engine/sending/connections.js";
import { lookAtAccount } from "../engine/sending/look-at-account.js";
import { deleteRemovedInBackground } from "../engine/sending/removed-accounts.js";
import { areSequencesUsed } from "../engine/sequences/are-sequences-used.js";
import { pauseAbandoned } from "../engine/sequences/pause-abandoned.js";
import { createAuthLink, isAccountGone } from "../engine/vendors/unipile.js";
import { env } from "../env.js";
import { isSignedOut, toSendingAccountDtos } from "./sending-view.js";

const MAX_ACCEPTED = 5;
const MAX_ACCEPTED_READ = 20;

export interface SendingMember {
  organizationId: string;
  userId: string;
}

interface StartConnectionInput extends SendingMember {
  campaignId: string | undefined;
  kind: SendingAccountKind;
  organizationSlug: string;
}

interface DisconnectInput extends SendingMember {
  connectionId: string;
}

type ConfirmConnectionInput = ConfirmSendingConnectionBody & SendingMember;

function conflict(): HTTPException {
  return new HTTPException(httpStatus.CONFLICT, { message: errors.CONFLICT });
}

function returnUrl(organizationSlug: string, campaignId: string | undefined): string {
  if (campaignId === undefined) {
    return new URL(routes.organizationSending(organizationSlug), env.APP_URL).href;
  }

  const url = new URL(routes.organizationSequence(organizationSlug), env.APP_URL);
  url.searchParams.set(campaignQueryParams.CAMPAIGN, campaignId);

  return url.href;
}

function notFound(): HTTPException {
  return new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
}

export class SendingService {
  public async listAccounts(member: SendingMember): Promise<SendingAccountDto[]> {
    return toSendingAccountDtos(await this.listRows(member), new Date());
  }

  public async listAccepted(member: SendingMember): Promise<AcceptedLeadDto[]> {
    const accepted = await repositories.leadConnection.listAccepted({
      ...member,
      leavesOutSequences: await areSequencesUsed(member),
      limit: MAX_ACCEPTED_READ,
    });
    const leads = await repositories.lead.listByIds(
      accepted.map(({ leadId }) => leadId),
      member.organizationId,
    );
    const leadsById = new Map(leads.map((lead) => [lead.id, lead]));

    return accepted
      .flatMap(({ address, leadId }) => {
        const lead = leadsById.get(leadId);
        return lead !== undefined && profileAddressOf(lead) === address
          ? [{ leadId, name: leadTitleOf(lead, undefined) }]
          : [];
      })
      .slice(0, MAX_ACCEPTED);
  }

  public async startConnection({
    campaignId,
    kind,
    organizationId,
    organizationSlug,
    userId,
  }: StartConnectionInput): Promise<string> {
    const attempt = { attemptedAt: new Date(), state: crypto.randomUUID() };
    const rows = await this.listRows({ organizationId, userId });
    const connected = rows.find((row) => row.kind === kind && row.connectedAt !== null);

    if (connected === undefined) {
      const login = { kind, organizationId, userId };
      await repositories.sendingAccount.releaseAttempts(login, attempt.attemptedAt);
      deleteRemovedInBackground(login);
      await repositories.sendingAccount.createAttempt({ ...attempt, ...login });
    } else if (
      !isSignedOut(connected) ||
      !(await repositories.sendingAccount.startReconnect(connected.id, attempt))
    ) {
      throw conflict();
    }

    const accountId = connected?.unipileAccountId ?? undefined;

    try {
      return await createAuthLink({
        accountId,
        kind,
        redirectUrl: returnUrl(organizationSlug, campaignId),
        state: attempt.state,
      });
    } catch (err) {
      if (accountId !== undefined && isAccountGone(err)) {
        await repositories.sendingAccount.forgetAccount(accountId, new Date());
        await pauseAbandoned();
        throw conflict();
      }

      throw new HTTPException(httpStatus.SERVICE_UNAVAILABLE, {
        message: errors.SERVICE_UNAVAILABLE,
        cause: err,
      });
    }
  }

  public async confirmConnection({
    accountId,
    organizationId,
    state,
    userId,
  }: ConfirmConnectionInput): Promise<void> {
    const attempt = await repositories.sendingAccount.findByState(state);

    if (attempt?.organizationId !== organizationId || attempt.userId !== userId) {
      throw notFound();
    }

    if (
      attempt.removedAt !== null ||
      (attempt.unipileAccountId !== null && attempt.unipileAccountId !== accountId)
    ) {
      throw conflict();
    }

    await repositories.sendingAccount.confirm(attempt.id, {
      confirmedAt: new Date(),
      returnedAccountId: accountId,
    });

    if (attempt.connectedAt !== null) {
      await reportFailure(
        "sending_reconnect",
        async () => lookAtAccount({ ...attempt, unipileAccountId: accountId }),
        { sendingAccountId: attempt.id },
      );
      return;
    }

    if (
      !(await connectIfProven(attempt.id)) &&
      !(await this.canStillConnect({ ...attempt, organizationId, userId }))
    ) {
      throw conflict();
    }
  }

  public async disconnect({
    connectionId,
    organizationId,
    userId,
  }: DisconnectInput): Promise<void> {
    const account = await repositories.sendingAccount.findById(connectionId);

    if (
      account?.organizationId !== organizationId ||
      account.userId !== userId ||
      account.connectedAt === null
    ) {
      throw notFound();
    }

    const login = { kind: account.kind, organizationId, userId };
    await repositories.sendingAccount.release(login, new Date());
    await pauseAbandoned();
    deleteRemovedInBackground(login);
  }

  private async canStillConnect({
    id,
    kind,
    organizationId,
    userId,
  }: SendingAccount & SendingMember): Promise<boolean> {
    const rows = await this.listRows({ organizationId, userId });
    const ofKind = rows.filter((row) => row.kind === kind);
    const current = ofKind.find(({ connectedAt }) => connectedAt !== null) ?? ofKind[0];

    return current?.id === id;
  }

  private async listRows({ organizationId, userId }: SendingMember): Promise<SendingAccount[]> {
    return repositories.sendingAccount.listForMember({
      attemptedSince: openAttemptsSince(new Date()),
      organizationId,
      userId,
    });
  }
}
