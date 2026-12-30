import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ContentPostListResponseSchema } from "@huglead/shared/dtos";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { requireContentOf } from "../middlewares/content.middleware.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { contentPostService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentPostListRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/content/posts",
  middleware: [userLimiter(time.TEN_SECONDS, 60)],
  request: {
    params: OrganizationIdParamsSchema,
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ContentPostListResponseSchema } },
      description: "The organization's newest 500 posts",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
  },
});

export const organizationContentPostListHandler: RouteHandler<
  typeof organizationContentPostListRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireContentOf(organizationId, userId);
  const data = await contentPostService.list(organizationId);

  return c.json({ success: true, data }, httpStatus.OK);
};
