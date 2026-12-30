import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ContentResponseSchema } from "@huglead/shared/dtos";
import { UpdateContentBodySchema } from "@huglead/shared/validators";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { requireContentOf } from "../middlewares/content.middleware.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { contentService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationContentNotFoundResponse,
  OrganizationIdParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentUpdateRoute = createRoute({
  method: "patch",
  path: "/api/organizations/{organizationId}/content",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationIdParamsSchema,
    body: {
      content: { "application/json": { schema: UpdateContentBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ContentResponseSchema } },
      description:
        "Switched on or off for the whole organization. While it is off no news comes in, nothing " +
        "is written or sent, and scheduled posts wait",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentNotFoundResponse,
  },
});

export const organizationContentUpdateHandler: RouteHandler<
  typeof organizationContentUpdateRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  await requireContentOf(organizationId, requireUser(c).id);
  await contentService.setOn(organizationId, c.req.valid("json").isOn);

  return c.json(
    { success: true, data: await contentService.readContent(organizationId) },
    httpStatus.OK,
  );
};
