import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { LeadConversationResponseSchema } from "@huglead/shared/dtos";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireSendingOf } from "../middlewares/sending.middleware.js";
import { leadMessageService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationLeadConversationNotFoundResponse,
  OrganizationLeadParamsSchema,
  organizationSendingUnavailableResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationLeadsConversationRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/leads/{leadId}/conversation",
  middleware: [userLimiter(time.TEN_SECONDS, 60)],
  request: { params: OrganizationLeadParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadConversationResponseSchema } },
      description: "What was sent to this lead with Huglead, by anyone in the organization",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationLeadConversationNotFoundResponse,
    [httpStatus.SERVICE_UNAVAILABLE]: organizationSendingUnavailableResponse,
  },
});

export const organizationLeadsConversationHandler: RouteHandler<
  typeof organizationLeadsConversationRoute,
  AppEnv
> = async (c) => {
  const { leadId, organizationId } = c.req.valid("param");
  const user = requireUser(c);
  await requireSendingOf(organizationId, user);

  return c.json(
    {
      success: true,
      data: await leadMessageService.conversation({ leadId, organizationId, userId: user.id }),
    },
    httpStatus.OK,
  );
};
