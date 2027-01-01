import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, LeadConversationResponseSchema } from "@huglead/shared/dtos";
import { RequestLeadConnectionBodySchema } from "@huglead/shared/validators";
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

export const organizationLeadsRequestConnectionRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/leads/{leadId}/connection-request",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationLeadParamsSchema,
    body: {
      content: { "application/json": { schema: RequestLeadConnectionBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadConversationResponseSchema } },
      description:
        "What became of the connection request to the lead on LinkedIn. One press sends at most " +
        "one, without a note, and none to someone who is connected, was asked or asked first. The " +
        "lead stays ready, because nothing was said yet",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationLeadConversationNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description:
        "Nothing was sent: the profile isn't the one the caller saw (`MESSAGE_CHANGED`), or a " +
        "sequence sends to the lead right now (`SEQUENCE_SENDING`)",
    },
    [httpStatus.SERVICE_UNAVAILABLE]: organizationSendingUnavailableResponse,
  },
});

export const organizationLeadsRequestConnectionHandler: RouteHandler<
  typeof organizationLeadsRequestConnectionRoute,
  AppEnv
> = async (c) => {
  const viewer = await requireLeadViewer(c, c.req.valid("param"));

  return c.json(
    {
      success: true,
      data: await keepAlive(leadMessageService.requestConnection(viewer, c.req.valid("json"))),
    },
    httpStatus.OK,
  );
};
