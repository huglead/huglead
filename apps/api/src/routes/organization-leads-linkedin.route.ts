import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { LeadConversationResponseSchema } from "@huglead/shared/dtos";
import { keepAlive } from "../lib/background.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireLeadViewer } from "../middlewares/sending.middleware.js";
import { leadMessageService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationLeadConversationNotFoundResponse,
  OrganizationLeadParamsSchema,
  organizationSendingUnavailableResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationLeadsLinkedinRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/leads/{leadId}/linkedin",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: { params: OrganizationLeadParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadConversationResponseSchema } },
      description:
        "The conversation, after reading how the caller's LinkedIn account knows the lead. The " +
        "profile is read at most once a day per lead, every six hours while a request waits, " +
        "every 15 seconds and five times a day while the lead's own request does, and forty " +
        "times a day in all. With no read left, the lead's own request counts as unknown",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationLeadConversationNotFoundResponse,
    [httpStatus.SERVICE_UNAVAILABLE]: organizationSendingUnavailableResponse,
  },
});

export const organizationLeadsLinkedinHandler: RouteHandler<
  typeof organizationLeadsLinkedinRoute,
  AppEnv
> = async (c) => {
  const viewer = await requireLeadViewer(c, c.req.valid("param"));

  return c.json(
    {
      success: true,
      data: await keepAlive(leadMessageService.lookAtLinkedin(viewer)),
    },
    httpStatus.OK,
  );
};
