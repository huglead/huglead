import type { SendingAccountKind } from "@huglead/db";
import {
  type SendingAccountDto,
  SendingLinkResponseSchema,
  SendingResponseSchema,
} from "@huglead/shared/dtos";
import type { ConfirmSendingConnectionBody } from "@huglead/shared/validators";
import { env } from "../../src/env.js";
import { sentJobs } from "./cloudflare-workers.js";
import { deliverJobs } from "./engine-profile.js";
import { FakeUnipile, type UnipileEvent } from "./fake-unipile.js";
import { installFetchRoutes, routeOrigin } from "./fetch-routes.js";
import type { OrganizationRoster } from "./organization-roster.js";
import type { RequestTarget, sessionClient, SessionTestUser } from "./session-client.js";

const UNIPILE_ORIGIN = "https://api.unipile.com";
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

  return {
    accounts: async (user: SessionTestUser, to: OrganizationId): Promise<SendingAccountDto[]> => {
      const response = await web(user, "GET", `/organizations/${to.organizationId}/sending`);
      const { data } = SendingResponseSchema.parse(await response.json());

      return data.status === "on" ? data.accounts : [];
    },

    confirm: async (
      user: SessionTestUser,
      to: OrganizationId,
      body: ConfirmSendingConnectionBody,
    ) => web(user, "POST", `${connectionsPath(to)}/confirm`, body),

    deliver: async ({ body, signature }: UnipileEvent): Promise<Response> =>
      app.request("/api/webhooks/unipile", {
        method: "POST",
        headers: { "content-type": "application/json", "unipile-signature": signature },
        body,
      }),

    link: async (user: SessionTestUser, to: OrganizationId, kind: SendingAccountKind) => {
      const response = await start(user, to, kind);
      return SendingLinkResponseSchema.parse(await response.json()).data.link;
    },

    runJobs: async (): Promise<unknown[]> => deliverJobs(sentJobs.splice(0)),

    start,
  };
}
