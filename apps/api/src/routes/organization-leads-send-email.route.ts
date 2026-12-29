import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, LeadConversationResponseSchema } from "@huglead/shared/dtos";
import { SendLeadEmailBodySchema } from "@huglead/shared/validators";
import { keepAlive } from "../lib/background.js";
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

export const organizationLeadsSendEmailRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/leads/{leadId}/messages/email/send",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationLeadParamsSchema,
    body: {
      content: { "application/json": { schema: SendLeadEmailBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadConversationResponseSchema } },
      description:
        "What became of the email. One press sends at most one: a press that comes second, or that " +
        "has no mailbox to send from, sends nothing and gets the current state",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationLeadConversationNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The message or the address isn't the one the caller saw. Nothing was sent",
    },
    [httpStatus.SERVICE_UNAVAILABLE]: organizationSendingUnavailableResponse,
  },
});

export const organizationLeadsSendEmailHandler: RouteHandler<
  typeof organizationLeadsSendEmailRoute,
  AppEnv
> = async (c) => {
  const { leadId, organizationId } = c.req.valid("param");
  const user = requireUser(c);
  await requireSendingOf(organizationId, user);
  const viewer = { leadId, organizationId, userId: user.id };

  return c.json(
    {
      success: true,
      data: await keepAlive(leadMessageService.sendEmail(viewer, c.req.valid("json"))),
    },
    httpStatus.OK,
  );
};
