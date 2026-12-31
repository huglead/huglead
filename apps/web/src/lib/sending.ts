import { httpStatus, time } from "@huglead/shared/constants";
import type {
  SendingAccountDto,
  SendingAccountKind,
  SendingAccountState,
  SendingDto,
} from "@huglead/shared/dtos";
import type { ConfirmSendingConnectionBody } from "@huglead/shared/validators";
import type { StatusMessages } from "./api-response";

const CONNECTING_POLL_MS = 3 * time.ONE_SECOND;
const WATCH_POLL_MS = time.THIRTY_SECONDS;
const UNAVAILABLE = "Sending isn't available right now.";

const RETURN_PROBLEMS: ReadonlyMap<string, string> = new Map([
  [
    "api/already_exists",
    "This account is already connected to Huglead, maybe in another organization.",
  ],
  ["provider/account_mismatch", "Log in with the same account as before, or disconnect it first."],
]);

export const sendingAccountNames: Readonly<Record<SendingAccountKind, string>> = {
  email: "Email",
  linkedin: "LinkedIn",
};

export const SENDING_FAILED = "That didn't work. Try again.";

export const SENDING_ERROR_MESSAGES: StatusMessages = {
  [httpStatus.SERVICE_UNAVAILABLE]: UNAVAILABLE,
};

export interface SendingReturn {
  confirmation: ConfirmSendingConnectionBody | null;
  problem: string | null;
}

export type SendingAccountAction = "Connect" | "Disconnect" | "Reconnect";

export interface SendingAccountView {
  actions: readonly SendingAccountAction[];
  dot: "success" | "warning" | null;
  note: string | null;
  status: string;
}

const VIEWS: Readonly<Record<SendingAccountState, SendingAccountView>> = {
  not_connected: { actions: ["Connect"], dot: null, note: null, status: "Not connected" },
  connecting: { actions: [], dot: null, note: null, status: "Connecting…" },
  connected: { actions: ["Disconnect"], dot: "success", note: null, status: "Connected" },
  signed_out: {
    actions: ["Reconnect", "Disconnect"],
    dot: "warning",
    note: null,
    status: "Signed out",
  },
  unreachable: {
    actions: ["Disconnect"],
    dot: null,
    note: null,
    status: "Not reachable right now. Unipile is trying again.",
  },
  unavailable: { actions: ["Disconnect"], dot: null, note: null, status: UNAVAILABLE },
};

export function readSendingReturn(params: Pick<URLSearchParams, "get">): SendingReturn | null {
  const accountId = params.get("account_id");
  const errorType = params.get("error_type");
  const state = params.get("state");

  if (errorType !== null) {
    return { confirmation: null, problem: RETURN_PROBLEMS.get(errorType) ?? SENDING_FAILED };
  }

  if (accountId && state) {
    return { confirmation: { accountId, state }, problem: null };
  }

  return accountId === null && state === null
    ? null
    : { confirmation: null, problem: SENDING_FAILED };
}

export function sendingAccountView(
  { isSlow, state }: SendingAccountDto,
  mayConnect: boolean,
): SendingAccountView {
  const view = VIEWS[state];

  return {
    ...view,
    actions: mayConnect ? view.actions : view.actions.filter((action) => action === "Disconnect"),
    note: isSlow ? "This is taking longer than usual. You can leave this page open." : view.note,
  };
}

export function sendingPollMs(sending: SendingDto | undefined): number | false {
  if (sending?.status === "off") {
    return false;
  }

  const isConnecting =
    sending?.status === "on" && sending.accounts.some(({ state }) => state === "connecting");

  return isConnecting ? CONNECTING_POLL_MS : WATCH_POLL_MS;
}
