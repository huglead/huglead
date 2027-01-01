import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, LeadConversationResponseSchema } from "@huglead/shared/dtos";
import { AnswerLeadBodySchema } from "@huglead/shared/validators";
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

export const organizationLeadsAnswerRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/leads/{leadId}/conversation/answers",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationLeadParamsSchema,
    body: {
      content: { "application/json": { schema: AnswerLeadBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadConversationResponseSchema } },
      description:
        "What became of the answer, which goes to whoever wrote last before the message the " +
        "caller saw. The same words go out again only for a caller who saw every time they went " +
        "out before. An answer from a caller who missed the last one, that comes while another " +
        "one is still under way, or whose account is gone or signed out, sends nothing and gets " +
        "the current state",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.FORBIDDEN]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The conversation started from another member's account",
    },
    [httpStatus.NOT_FOUND]: organizationLeadConversationNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Nothing was sent: a sequence sends to the lead right now (`SEQUENCE_SENDING`)",
    },
    [httpStatus.SERVICE_UNAVAILABLE]: organizationSendingUnavailableResponse,
  },
});

export const organizationLeadsAnswerHandler: RouteHandler<
  typeof organizationLeadsAnswerRoute,
  AppEnv
> = async (c) => {
  const viewer = await requireLeadViewer(c, c.req.valid("param"));

  return c.json(
    {
      success: true,
      data: await keepAlive(leadMessageService.answer(viewer, c.req.valid("json"))),
    },
    httpStatus.OK,
  );
};
