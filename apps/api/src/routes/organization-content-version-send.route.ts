import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ContentPostResponseSchema } from "@huglead/shared/dtos";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { requireContentOf } from "../middlewares/content.middleware.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { contentPostingService, contentPostService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationContentPostNotFoundResponse,
  organizationContentPostNotSentResponse,
  OrganizationContentVersionParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentVersionSendRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/content/posts/{postId}/versions/{network}/send",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationContentVersionParamsSchema,
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ContentPostResponseSchema } },
      description: "The post, with the version that wasn't sent on its way again",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentPostNotFoundResponse,
    [httpStatus.CONFLICT]: organizationContentPostNotSentResponse,
  },
});

export const organizationContentVersionSendHandler: RouteHandler<
  typeof organizationContentVersionSendRoute,
  AppEnv
> = async (c) => {
  const { network, organizationId, postId } = c.req.valid("param");
  await requireContentOf(organizationId, requireUser(c).id);
  await contentPostingService.sendAgain({ network, organizationId, postId });
  const data = await contentPostService.read({ id: postId, organizationId });

  return c.json({ success: true, data }, httpStatus.OK);
};
