import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { LeadUsageResponseSchema } from "@huglead/shared/dtos";
import { leadUsageOf } from "../engine/lead-limit.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireOrganizationMembershipForShell } from "../middlewares/organization.middleware.js";
import {
  invalidRequestResponse,
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
} from "./organization-route-common.js";

export const organizationLeadUsageRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/lead-usage",
  middleware: [userLimiter(time.TEN_SECONDS, 60)],
  request: { params: OrganizationIdParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadUsageResponseSchema } },
      description: "How many people Huglead has checked for the account, and how many it can check",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
  },
});

export const organizationLeadUsageHandler: RouteHandler<
  typeof organizationLeadUsageRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  await requireOrganizationMembershipForShell(c, organizationId);

  return c.json({ success: true, data: await leadUsageOf(organizationId) }, httpStatus.OK);
};
