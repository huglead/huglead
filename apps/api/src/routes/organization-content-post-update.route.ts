import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { SuccessResponseSchema, toSuccessResponseDto } from "@huglead/shared/dtos";
import { UpdateContentPostBodySchema } from "@huglead/shared/validators";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { requireContentOf } from "../middlewares/content.middleware.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { contentPostService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationContentPostNotFoundResponse,
  organizationContentPostOutResponse,
  OrganizationContentPostParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentPostUpdateRoute = createRoute({
  method: "patch",
  path: "/api/organizations/{organizationId}/content/posts/{postId}",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: {
    params: OrganizationContentPostParamsSchema,
    body: {
      content: { "application/json": { schema: UpdateContentPostBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: SuccessResponseSchema } },
      description: "Saved",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentPostNotFoundResponse,
    [httpStatus.CONFLICT]: organizationContentPostOutResponse,
  },
});

export const organizationContentPostUpdateHandler: RouteHandler<
  typeof organizationContentPostUpdateRoute,
  AppEnv
> = async (c) => {
  const { organizationId, postId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireContentOf(organizationId, userId);
  await contentPostService.setStoryLink(
    { id: postId, organizationId },
    c.req.valid("json").hasStoryLink,
  );

  return c.json(toSuccessResponseDto(), httpStatus.OK);
};
