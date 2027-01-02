import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { type DomainsDto, DomainsResponseSchema } from "@huglead/shared/dtos";
import { isInboxkitSetUp } from "../engine/vendors/inboxkit.js";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { areMailboxesOn } from "../lib/feature-flags.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireOrganizationMembershipForShellOf } from "../middlewares/organization.middleware.js";
import type { DomainViewer } from "../services/domain.service.js";
import { domainService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
} from "./organization-route-common.js";

export const organizationDomainsGetRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/domains",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: { params: OrganizationIdParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: DomainsResponseSchema } },
      description:
        "The organization's domains for sending emails, and whether the caller can buy one: `off` " +
        "when the feature isn't on for them, `unavailable` while Huglead can't buy any",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
  },
});

async function domainsOf(viewer: DomainViewer): Promise<DomainsDto> {
  if (!(await areMailboxesOn(viewer.userId))) {
    return { status: "off" };
  }

  if (!isInboxkitSetUp()) {
    return { status: "unavailable" };
  }

  return { status: "on", ...(await domainService.read(viewer)) };
}

export const organizationDomainsGetHandler: RouteHandler<
  typeof organizationDomainsGetRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  const { viewerRole } = await requireOrganizationMembershipForShellOf(organizationId, userId);
  const domains = await domainsOf({ organizationId, userId, viewerRole });

  return c.json({ success: true, data: domains }, httpStatus.OK);
};
