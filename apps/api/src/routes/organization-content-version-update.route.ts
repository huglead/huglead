import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { SuccessResponseSchema, toSuccessResponseDto } from "@huglead/shared/dtos";
import { UpdateContentVersionBodySchema } from "@huglead/shared/validators";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { requireContentOf } from "../middlewares/content.middleware.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { contentPostService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationContentPostNotFoundResponse,
  organizationContentPostOutResponse,
  OrganizationContentVersionParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentVersionUpdateRoute = createRoute({
  method: "patch",
  path: "/api/organizations/{organizationId}/content/posts/{postId}/versions/{network}",
  middleware: [userLimiter(time.TEN_SECONDS, 50)],
  request: {
    params: OrganizationContentVersionParamsSchema,
    body: {
      content: { "application/json": { schema: UpdateContentVersionBodySchema } },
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

export const organizationContentVersionUpdateHandler: RouteHandler<
  typeof organizationContentVersionUpdateRoute,
  AppEnv
> = async (c) => {
  const { network, organizationId, postId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireContentOf(organizationId, userId);
  await contentPostService.saveText({
    ...c.req.valid("json"),
    network,
    organizationId,
    postId,
  });

  return c.json(toSuccessResponseDto(), httpStatus.OK);
};
