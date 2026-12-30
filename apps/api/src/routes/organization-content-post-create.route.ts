import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ContentPostResponseSchema } from "@huglead/shared/dtos";
import { CreateContentPostBodySchema } from "@huglead/shared/validators";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { requireContentOf } from "../middlewares/content.middleware.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { contentPostService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationContentPostNotFoundResponse,
  organizationContentWritingLimitResponse,
  organizationContentWritingOffResponse,
  OrganizationIdParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentPostCreateRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/content/posts",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationIdParamsSchema,
    body: {
      content: { "application/json": { schema: CreateContentPostBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ContentPostResponseSchema } },
      description: "The new draft, with one version being written for each connected network",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentPostNotFoundResponse,
    [httpStatus.CONFLICT]: organizationContentWritingOffResponse,
    [httpStatus.TOO_MANY_REQUESTS]: organizationContentWritingLimitResponse,
  },
});

export const organizationContentPostCreateHandler: RouteHandler<
  typeof organizationContentPostCreateRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireContentOf(organizationId, userId);
  const data = await contentPostService.create({
    ...c.req.valid("json"),
    organizationId,
    userId,
  });

  return c.json({ success: true, data }, httpStatus.OK);
};
