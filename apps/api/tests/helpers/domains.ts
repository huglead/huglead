import { httpStatus } from "@huglead/shared/constants";
import {
  type DomainSearchDto,
  DomainSearchResponseSchema,
  type DomainsOnDto,
  DomainsResponseSchema,
} from "@huglead/shared/dtos";
import { expect } from "vitest";
import { env } from "../../src/env.js";
import { settleBackgroundWork } from "./cloudflare-workers.js";
import { FakeInboxkit } from "./fake-inboxkit.js";
import { installFetchRoutes, routeOrigin } from "./fetch-routes.js";
import type { OrganizationRoster } from "./organization-roster.js";
import type { sessionClient, SessionTestUser } from "./session-client.js";

export const INBOXKIT_ORIGIN = "https://api.inboxkit.com";
export const INBOXKIT_KEY = "inboxkit-key";
export const INBOXKIT_WORKSPACE = "inboxkit-workspace";
export const SITE = "example.com";
export const REGISTRANT = {
  first_name: "Ada",
  last_name: "Invented",
  email: "domains@huglead.example",
  phone: "+12025550100",
  address_line1: "1 Invented Street",
  city: "Springfield",
  state: "IL",
  country: "US",
  postal_code: "62701",
};

type OrganizationId = Pick<OrganizationRoster, "organizationId">;

export function serveInboxkit(): FakeInboxkit {
  env.DOMAIN_REGISTRANT = JSON.stringify(REGISTRANT);
  env.FEATURE_FLAGS_ON = ["mailboxes", "send-from-huglead"];
  env.INBOXKIT_API_KEY = INBOXKIT_KEY;
  env.INBOXKIT_EVENTS_SECRET = "inboxkit-events-secret";
  env.INBOXKIT_WORKSPACE_ID = INBOXKIT_WORKSPACE;

  const inboxkit = new FakeInboxkit({ apiKey: INBOXKIT_KEY, workspaceId: INBOXKIT_WORKSPACE });

  routeOrigin(INBOXKIT_ORIGIN, async (request) => inboxkit.app.fetch(request));

  return inboxkit;
}

export function setUpInboxkit(): FakeInboxkit {
  installFetchRoutes();
  return serveInboxkit();
}

export function domainsClient(web: ReturnType<typeof sessionClient>) {
  const pathOf = ({ organizationId }: OrganizationId) => `/organizations/${organizationId}/domains`;

  const search = async (user: SessionTestUser, to: OrganizationId, name?: string) =>
    web(
      user,
      "GET",
      `${pathOf(to)}/search${name === undefined ? "" : `?name=${encodeURIComponent(name)}`}`,
    );

  return {
    buy: async (user: SessionTestUser, to: OrganizationId, name: string): Promise<Response> =>
      web(user, "POST", pathOf(to), { name }),

    found: async (
      user: SessionTestUser,
      to: OrganizationId,
      name?: string,
    ): Promise<DomainSearchDto> => {
      const response = await search(user, to, name);
      return DomainSearchResponseSchema.parse(await response.json()).data;
    },

    page: async (user: SessionTestUser, to: OrganizationId): Promise<DomainsOnDto> => {
      const response = await web(user, "GET", pathOf(to));
      expect(response.status).toBe(httpStatus.OK);
      const { data } = DomainsResponseSchema.parse(await response.json());

      if (data.status !== "on") {
        throw new Error(`Domains are ${data.status}`);
      }

      return data;
    },

    requestCheck: async (user: SessionTestUser, to: OrganizationId): Promise<number> => {
      const response = await web(user, "POST", `${pathOf(to)}/company-check`);
      await settleBackgroundWork();

      return response.status;
    },

    search,
  };
}
