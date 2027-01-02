import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { LeadResponseSchema, OpenLeadSchema } from "@huglead/shared/dtos";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requirePaidOrganizationActionOf } from "../middlewares/organization.middleware.js";
import { leadService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationLeadNotFoundResponse,
  OrganizationLeadParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationLeadsOpenedRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/leads/{leadId}/opened",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: {
    params: OrganizationLeadParamsSchema,
    body: {
      content: { "application/json": { schema: OpenLeadSchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadResponseSchema } },
      description:
        "The opened lead; a message is being written when it is ready and has no current one, " +
        "and its company is looked up when little is known about it",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationLeadNotFoundResponse,
  },
});

export const organizationLeadsOpenedHandler: RouteHandler<
  typeof organizationLeadsOpenedRoute,
  AppEnv
> = async (c) => {
  const { leadId, organizationId } = c.req.valid("param");
  const opened = c.req.valid("json");
  const { id: userId } = requireUser(c);
  await requirePaidOrganizationActionOf("readLeads", organizationId, userId);
  const data = await leadService.open({ leadId, organizationId, userId }, opened);

  return c.json({ success: true, data }, httpStatus.OK);
};
