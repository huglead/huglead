import type { SendingAccountKind } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import {
  type SendingAccountDto,
  SendingLinkResponseSchema,
  SendingResponseSchema,
} from "@huglead/shared/dtos";
import type { ConfirmSendingConnectionBody } from "@huglead/shared/validators";
import { expect, vi } from "vitest";
import { httpRequest } from "../../src/constants/http-request.constant.js";
import { env } from "../../src/env.js";
import { sentJobs, settleBackgroundWork } from "./cloudflare-workers.js";
import { deliverJobs } from "./engine-profile.js";
import { FakeUnipile, type Login, type Person, type UnipileEvent } from "./fake-unipile.js";
import { installFetchRoutes, routeOrigin } from "./fetch-routes.js";
import type { OrganizationRoster } from "./organization-roster.js";
import type { RequestTarget, sessionClient, SessionTestUser } from "./session-client.js";

export const UNIPILE_ORIGIN = "https://api.unipile.com";
const UNIPILE_KEY = "unipile-key";
export const UNIPILE_SECRET = "unipile-webhook-secret";

type OrganizationId = Pick<OrganizationRoster, "organizationId">;

export function setUpSending(): FakeUnipile {
  env.FEATURE_FLAGS_ON = ["send-from-huglead"];
  env.UNIPILE_API_KEY = UNIPILE_KEY;
  env.UNIPILE_WEBHOOK_SECRET = UNIPILE_SECRET;

  const unipile = new FakeUnipile({
    apiKey: UNIPILE_KEY,
    loginOrigin: "https://auth.unipile.com",
    webhookSecret: UNIPILE_SECRET,
    webhookUrl: `${env.BASE_URL}${httpRequest.UNIPILE_WEBHOOK_PATH}`,
  });

  installFetchRoutes();
  routeOrigin(UNIPILE_ORIGIN, async (request) => unipile.app.fetch(request));

  return unipile;
}

export function returnedIds(returnUrl: string): ConfirmSendingConnectionBody {
  const { searchParams } = new URL(returnUrl);

  return {
    accountId: searchParams.get("account_id") ?? "",
    state: searchParams.get("state") ?? "",
  };
}

export function sendingClient(app: RequestTarget, web: ReturnType<typeof sessionClient>) {
  const connectionsPath = ({ organizationId }: OrganizationId) =>
    `/organizations/${organizationId}/sending/connections`;

  const start = async (user: SessionTestUser, to: OrganizationId, kind: SendingAccountKind) =>
    web(user, "POST", connectionsPath(to), { kind });

  const link = async (user: SessionTestUser, to: OrganizationId, kind: SendingAccountKind) => {
    const response = await start(user, to, kind);
    return SendingLinkResponseSchema.parse(await response.json()).data.link;
  };

  const confirm = async (
    user: SessionTestUser,
    to: OrganizationId,
    body: ConfirmSendingConnectionBody,
  ) => web(user, "POST", `${connectionsPath(to)}/confirm`, body);

  const deliver = async ({ body, signature }: UnipileEvent): Promise<Response> =>
    app.request(httpRequest.UNIPILE_WEBHOOK_PATH, {
      method: "POST",
      headers: { "content-type": "application/json", "unipile-signature": signature },
      body,
    });

  const runJobs = async (): Promise<unknown[]> => deliverJobs(sentJobs.splice(0));

  const receive = async ({ event }: Pick<Login, "event">): Promise<void> => {
    expect((await deliver(event)).status).toBe(httpStatus.OK);
    await runJobs();
  };

  const listed = async (
    user: SessionTestUser,
    to: OrganizationId,
  ): Promise<SendingAccountDto[]> => {
    const response = await web(user, "GET", `/organizations/${to.organizationId}/sending`);
    const { data } = SendingResponseSchema.parse(await response.json());

    return data.status === "on" ? data.accounts : [];
  };

  const connect = async (
    unipile: FakeUnipile,
    user: SessionTestUser,
    to: OrganizationId,
    kind: SendingAccountKind = "linkedin",
    person: Person = {},
  ): Promise<Login> => {
    const login = unipile.logIn(await link(user, to, kind), person);
    await receive(login);
    const { status } = await confirm(user, to, returnedIds(login.returnUrl));
    expect(status).toBe(httpStatus.OK);

    return login;
  };

  const disconnect = async (
    user: SessionTestUser,
    to: OrganizationId,
    connectionId: string,
  ): Promise<number> =>
    (await web(user, "DELETE", `${connectionsPath(to)}/${connectionId}`)).status;

  return {
    accounts: listed,

    confirm,

    connect,

    connectAgain: async (
      unipile: FakeUnipile,
      user: SessionTestUser,
      to: OrganizationId,
      accountId: string,
    ): Promise<Login> => {
      const { name, provider, user_id } = unipile.accountOf(accountId);
      const kind = provider === "linkedin" ? "linkedin" : "email";
      const connected = (await listed(user, to)).find((account) => account.kind === kind);
      await disconnect(user, to, connected?.id ?? "");
      await settleBackgroundWork();
      vi.setSystemTime(Date.now() + time.ONE_SECOND);
      const login = await connect(unipile, user, to, kind, { name, user_id });
      unipile.moveTo(login.accountId, accountId);

      return login;
    },

    deliver,

    disconnect,

    link,

    receive,

    runJobs,

    start,
  };
}
