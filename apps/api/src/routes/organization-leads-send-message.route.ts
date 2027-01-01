import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, LeadConversationResponseSchema } from "@huglead/shared/dtos";
import { SendLeadMessageBodySchema } from "@huglead/shared/validators";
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

export const organizationLeadsSendMessageRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/leads/{leadId}/messages/direct/send",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationLeadParamsSchema,
    body: {
      content: { "application/json": { schema: SendLeadMessageBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadConversationResponseSchema } },
      description:
        "What became of the message to the lead on LinkedIn. One press sends at most one: a press " +
        "that comes second, that has no LinkedIn to send from, or whose address isn't a LinkedIn " +
        "profile sends nothing and gets the current state. So does one to a lead the caller isn't " +
        "connected to",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationLeadConversationNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description:
        "Nothing was sent: the message or the address isn't the one the caller saw " +
        "(`MESSAGE_CHANGED`), or a sequence sends to the lead right now (`SEQUENCE_SENDING`)",
    },
    [httpStatus.SERVICE_UNAVAILABLE]: organizationSendingUnavailableResponse,
  },
});

export const organizationLeadsSendMessageHandler: RouteHandler<
  typeof organizationLeadsSendMessageRoute,
  AppEnv
> = async (c) => {
  const viewer = await requireLeadViewer(c, c.req.valid("param"));

  return c.json(
    {
      success: true,
      data: await keepAlive(leadMessageService.sendMessage(viewer, c.req.valid("json"))),
    },
    httpStatus.OK,
  );
};
