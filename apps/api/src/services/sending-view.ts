import { type SendingAccount, SendingAccountKind, SendingAccountStatus } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { SendingAccountDto, SendingAccountState } from "@huglead/shared/dtos";

const USUAL_WAIT_MS = time.ONE_MINUTE;

type ConnectedAccount = SendingAccount & { connectedAt: Date };

const CONNECTED_STATES: Readonly<Record<SendingAccountStatus, SendingAccountState>> = {
  running: "connected",
  disconnected: "signed_out",
  partial: "signed_out",
  errored: "unreachable",
  degraded: "unreachable",
  locked: "unavailable",
};

export function isSignedOut({ status }: Pick<SendingAccount, "status">): boolean {
  return CONNECTED_STATES[status] === "signed_out";
}

function isRecent(at: Date | null, now: Date): boolean {
  return at !== null && now.getTime() - at.getTime() < USUAL_WAIT_MS;
}

function isConnected(row: SendingAccount): row is ConnectedAccount {
  return row.connectedAt !== null;
}

function connectedDto(account: ConnectedAccount, now: Date): SendingAccountDto {
  const { confirmedAt, connectedAt, id, kind, name, status } = account;
  const isBackAgain = confirmedAt !== null && confirmedAt > connectedAt;
  const isReconnecting = isSignedOut(account) && isBackAgain && isRecent(confirmedAt, now);

  return {
    id,
    kind,
    state: isReconnecting ? "connecting" : CONNECTED_STATES[status],
    name,
    isSlow: false,
  };
}

function accountDto(
  newestFirst: readonly SendingAccount[],
  kind: SendingAccountKind,
  now: Date,
): SendingAccountDto {
  const rows = newestFirst.filter((row) => row.kind === kind);
  const connected = rows.find(isConnected);

  if (connected !== undefined) {
    return connectedDto(connected, now);
  }

  const { addedAt = null, confirmedAt = null } = rows[0] ?? {};
  const isConnecting = confirmedAt !== null || isRecent(addedAt, now);

  return {
    id: null,
    kind,
    state: isConnecting ? "connecting" : "not_connected",
    name: null,
    isSlow: confirmedAt !== null && !isRecent(confirmedAt, now),
  };
}

export function toSendingAccountDtos(
  newestFirst: readonly SendingAccount[],
  now: Date,
): SendingAccountDto[] {
  return Object.values(SendingAccountKind).map((kind) => accountDto(newestFirst, kind, now));
}
