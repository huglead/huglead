import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, LeadConversationResponseSchema } from "@huglead/shared/dtos";
import { PostLeadCommentBodySchema } from "@huglead/shared/validators";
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

export const organizationLeadsPostCommentRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/leads/{leadId}/messages/reply/send",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationLeadParamsSchema,
    body: {
      content: { "application/json": { schema: PostLeadCommentBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadConversationResponseSchema } },
      description:
        "What became of the comment on the lead's LinkedIn post. One press posts at most one: a " +
        "press that comes second, that has no LinkedIn to post from, or whose post or text can't " +
        "be posted for the caller, posts nothing and gets the current state",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationLeadConversationNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The message or the address isn't the one the caller saw. Nothing was posted",
    },
    [httpStatus.SERVICE_UNAVAILABLE]: organizationSendingUnavailableResponse,
  },
});

export const organizationLeadsPostCommentHandler: RouteHandler<
  typeof organizationLeadsPostCommentRoute,
  AppEnv
> = async (c) => {
  const { leadId, organizationId } = c.req.valid("param");
  const user = requireUser(c);
  await requireSendingOf(organizationId, user);
  const viewer = { leadId, organizationId, userId: user.id };

  return c.json(
    {
      success: true,
      data: await keepAlive(leadMessageService.postComment(viewer, c.req.valid("json"))),
    },
    httpStatus.OK,
  );
};
