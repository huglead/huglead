import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { SuccessResponseSchema, toSuccessResponseDto } from "@huglead/shared/dtos";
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

export const organizationContentPostRestoreRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/content/posts/{postId}/restore",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: {
    params: OrganizationContentPostParamsSchema,
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: SuccessResponseSchema } },
      description: "The post is back, as it was before it was discarded",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentPostNotFoundResponse,
  },
});

export const organizationContentPostRestoreHandler: RouteHandler<
  typeof organizationContentPostRestoreRoute,
  AppEnv
> = async (c) => {
  const { organizationId, postId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireContentOf(organizationId, userId);
  await contentPostService.restore({ id: postId, organizationId });

  return c.json(toSuccessResponseDto(), httpStatus.OK);
};
