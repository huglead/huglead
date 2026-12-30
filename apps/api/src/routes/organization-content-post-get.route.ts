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
  OrganizationContentPostParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentPostGetRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/content/posts/{postId}",
  middleware: [userLimiter(time.TEN_SECONDS, 60)],
  request: {
    params: OrganizationContentPostParamsSchema,
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ContentPostResponseSchema } },
      description: "The post with its story and everything else written from that story",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentPostNotFoundResponse,
  },
});

export const organizationContentPostGetHandler: RouteHandler<
  typeof organizationContentPostGetRoute,
  AppEnv
> = async (c) => {
  const { organizationId, postId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireContentOf(organizationId, userId);
  const data = await contentPostService.read({ id: postId, organizationId });

  return c.json({ success: true, data }, httpStatus.OK);
};
