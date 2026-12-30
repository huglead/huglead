import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ContentPostResponseSchema } from "@huglead/shared/dtos";
import { ScheduleContentPostBodySchema } from "@huglead/shared/validators";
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

export const organizationContentPostScheduleRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/content/posts/{postId}/schedule",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationContentPostParamsSchema,
    body: {
      content: { "application/json": { schema: ScheduleContentPostBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ContentPostResponseSchema } },
      description:
        "The post, waiting for its time. It goes to the networks that are connected now, and one " +
        "that was already scheduled keeps its networks",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentPostNotFoundResponse,
    [httpStatus.CONFLICT]: organizationContentPostNotSentResponse,
  },
});

export const organizationContentPostScheduleHandler: RouteHandler<
  typeof organizationContentPostScheduleRoute,
  AppEnv
> = async (c) => {
  const { organizationId, postId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireContentOf(organizationId, userId);
  const place = { id: postId, organizationId };
  const scheduledAt = new Date(c.req.valid("json").scheduledAt);
  await contentPostingService.schedule({ ...place, scheduledAt, userId });

  return c.json({ success: true, data: await contentPostService.read(place) }, httpStatus.OK);
};
