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
  OrganizationContentPostParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentPostPublishRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/content/posts/{postId}/publish",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationContentPostParamsSchema,
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ContentPostResponseSchema } },
      description: "The post, on its way to every connected network it is written for",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentPostNotFoundResponse,
    [httpStatus.CONFLICT]: organizationContentPostNotSentResponse,
  },
});

export const organizationContentPostPublishHandler: RouteHandler<
  typeof organizationContentPostPublishRoute,
  AppEnv
> = async (c) => {
  const { organizationId, postId } = c.req.valid("param");
  await requireContentOf(organizationId, requireUser(c).id);
  const place = { id: postId, organizationId };
  await contentPostingService.publish(place);

  return c.json({ success: true, data: await contentPostService.read(place) }, httpStatus.OK);
};
