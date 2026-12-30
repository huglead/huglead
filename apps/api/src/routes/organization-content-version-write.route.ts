import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ContentPostResponseSchema } from "@huglead/shared/dtos";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { requireContentOf } from "../middlewares/content.middleware.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { contentPostService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationContentPostNotFoundResponse,
  OrganizationContentVersionParamsSchema,
  organizationContentWritingLimitResponse,
  organizationContentWritingOffResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentVersionWriteRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/content/posts/{postId}/versions/{network}/write",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationContentVersionParamsSchema,
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ContentPostResponseSchema } },
      description: "The post, with this version being written unless it is written already",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentPostNotFoundResponse,
    [httpStatus.CONFLICT]: organizationContentWritingOffResponse,
    [httpStatus.TOO_MANY_REQUESTS]: organizationContentWritingLimitResponse,
  },
});

export const organizationContentVersionWriteHandler: RouteHandler<
  typeof organizationContentVersionWriteRoute,
  AppEnv
> = async (c) => {
  const { network, organizationId, postId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireContentOf(organizationId, userId);
  const data = await contentPostService.writeVersion({
    id: postId,
    network,
    organizationId,
    userId,
  });

  return c.json({ success: true, data }, httpStatus.OK);
};
