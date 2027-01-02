import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, LeadResponseSchema, SetLeadStatusSchema } from "@huglead/shared/dtos";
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

export const organizationLeadsStatusRoute = createRoute({
  method: "put",
  path: "/api/organizations/{organizationId}/leads/{leadId}/status",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: {
    params: OrganizationLeadParamsSchema,
    body: {
      content: { "application/json": { schema: SetLeadStatusSchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadResponseSchema } },
      description:
        "The lead with its new status. Steps after a lower status are taken back, and a lead " +
        "that was never prepared is `new` instead of `ready`",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationLeadNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Huglead is still preparing the lead or has hidden it (`CONFLICT`)",
    },
  },
});

export const organizationLeadsStatusHandler: RouteHandler<
  typeof organizationLeadsStatusRoute,
  AppEnv
> = async (c) => {
  const { leadId, organizationId } = c.req.valid("param");
  const { status } = c.req.valid("json");
  const { id: userId } = requireUser(c);
  await requirePaidOrganizationActionOf("decideLeads", organizationId, userId);
  const data = await leadService.setStatus({ leadId, organizationId, userId }, status);

  return c.json({ success: true, data }, httpStatus.OK);
};
