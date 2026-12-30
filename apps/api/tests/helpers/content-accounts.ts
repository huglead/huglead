import type { ContentNetwork } from "@huglead/db";
import { httpStatus } from "@huglead/shared/constants";
import {
  type ContentAccountDto,
  ContentLinkResponseSchema,
  ContentResponseSchema,
} from "@huglead/shared/dtos";
import type { ConfirmContentAccountBody } from "@huglead/shared/validators";
import { expect } from "vitest";
import { env } from "../../src/env.js";
import { settleBackgroundWork } from "./cloudflare-workers.js";
import {
  ADAPTLYPOST_PATH,
  type AdaptlyPostEvent,
  type AdaptlyPostLogin,
  FakeAdaptlyPost,
  type FakeProfile,
} from "./fake-adaptlypost.js";
import { installFetchRoutes, routeOrigin } from "./fetch-routes.js";
import type { OrganizationRoster } from "./organization-roster.js";
import type { RequestTarget, sessionClient, SessionTestUser } from "./session-client.js";

const ADAPTLYPOST_ORIGIN = "https://post.adaptlypost.com";
export const ADAPTLYPOST_URL = `${ADAPTLYPOST_ORIGIN}${ADAPTLYPOST_PATH}`;
const ADAPTLYPOST_KEY = "adaptlypost-key";
export const ADAPTLYPOST_SECRET = "adaptlypost-webhook-secret";

type OrganizationId = Pick<OrganizationRoster, "organizationId">;

export function setUpAdaptlyPost(): FakeAdaptlyPost {
  env.FEATURE_FLAGS_ON = ["free-content"];
  env.ADAPTLYPOST_API_KEY = ADAPTLYPOST_KEY;
  env.ADAPTLYPOST_WEBHOOK_SECRET = ADAPTLYPOST_SECRET;

  const adaptlyPost = new FakeAdaptlyPost({
    apiKey: ADAPTLYPOST_KEY,
    loginOrigin: "https://auth.adaptlypost.com",
    webhookSecret: ADAPTLYPOST_SECRET,
  });

  installFetchRoutes();
  routeOrigin(ADAPTLYPOST_ORIGIN, async (request) => adaptlyPost.app.fetch(request));

  return adaptlyPost;
}

export function returnedFrom(returnUrl: string): ConfirmContentAccountBody {
  const { searchParams } = new URL(returnUrl);

  return {
    accountId: searchParams.get("accountId") ?? "",
    state: searchParams.get("state") ?? "",
  };
}

export async function deliverAdaptlyPostEvent(
  app: RequestTarget,
  { body, signature, timestamp }: AdaptlyPostEvent,
): Promise<Response> {
  return app.request("/api/webhooks/adaptlypost", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-adaptly-signature": signature,
      "x-adaptly-timestamp": timestamp,
    },
    body,
  });
}

export function contentAccountsClient(web: ReturnType<typeof sessionClient>) {
  const pathOf = ({ organizationId }: OrganizationId) =>
    `/organizations/${organizationId}/content/accounts`;

  const start = async (user: SessionTestUser, to: OrganizationId, network: ContentNetwork) =>
    web(user, "POST", pathOf(to), { network });

  const link = async (user: SessionTestUser, to: OrganizationId, network: ContentNetwork) => {
    const response = await start(user, to, network);
    return ContentLinkResponseSchema.parse(await response.json()).data.link;
  };

  const confirm = async (
    user: SessionTestUser,
    to: OrganizationId,
    { returnUrl }: Pick<AdaptlyPostLogin, "returnUrl">,
  ): Promise<Response> => {
    const response = await web(user, "POST", `${pathOf(to)}/confirm`, returnedFrom(returnUrl));
    await settleBackgroundWork();

    return response;
  };

  const listed = async (
    user: SessionTestUser,
    { organizationId }: OrganizationId,
  ): Promise<ContentAccountDto[]> => {
    const response = await web(user, "GET", `/organizations/${organizationId}/content`);
    const { data } = ContentResponseSchema.parse(await response.json());

    return data.status === "on" ? data.accounts : [];
  };

  return {
    accounts: listed,

    confirm,

    connect: async (
      adaptlyPost: FakeAdaptlyPost,
      user: SessionTestUser,
      to: OrganizationId,
      network: ContentNetwork = "linkedin",
      profile: FakeProfile = {},
    ): Promise<AdaptlyPostLogin & { id: string }> => {
      const login = adaptlyPost.logIn(await link(user, to, network), profile);
      expect((await confirm(user, to, login)).status).toBe(httpStatus.OK);
      const account = (await listed(user, to)).find((one) => one.network === network);

      return { ...login, id: account?.id ?? "" };
    },

    disconnect: async (user: SessionTestUser, to: OrganizationId, id: string): Promise<number> =>
      (await web(user, "DELETE", `${pathOf(to)}/${id}`)).status,

    link,

    restore: async (user: SessionTestUser, to: OrganizationId, id: string): Promise<number> =>
      (await web(user, "POST", `${pathOf(to)}/${id}/restore`)).status,

    start,
  };
}
