import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { LeadConversationResponseSchema } from "@huglead/shared/dtos";
import { MessageChannelSchema } from "@huglead/storage-values";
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

export const organizationLeadsCheckMessageRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/leads/{leadId}/messages/{channel}/check",
  middleware: [userLimiter(time.ONE_MINUTE, 10)],
  request: {
    params: OrganizationLeadParamsSchema.extend({
      channel: MessageChannelSchema,
    }),
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadConversationResponseSchema } },
      description:
        "The state after looking once more in the caller's sent mail, under the lead's post for a " +
        "comment, or on LinkedIn for a message or a connection request. It looks only for what " +
        "the caller sent and couldn't be looked up before, and never sends",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationLeadConversationNotFoundResponse,
    [httpStatus.SERVICE_UNAVAILABLE]: organizationSendingUnavailableResponse,
  },
});

export const organizationLeadsCheckMessageHandler: RouteHandler<
  typeof organizationLeadsCheckMessageRoute,
  AppEnv
> = async (c) => {
  const { channel, ...lead } = c.req.valid("param");
  const viewer = await requireLeadViewer(c, lead);

  return c.json(
    { success: true, data: await keepAlive(leadMessageService.check(viewer, channel)) },
    httpStatus.OK,
  );
};
