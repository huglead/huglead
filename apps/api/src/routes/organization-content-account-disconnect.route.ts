import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ContentAccountDisconnectedResponseSchema } from "@huglead/shared/dtos";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { requireContentOf } from "../middlewares/content.middleware.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { contentAccountService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationContentAccountParamsSchema,
  organizationContentNotFoundResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentAccountDisconnectRoute = createRoute({
  method: "delete",
  path: "/api/organizations/{organizationId}/content/accounts/{accountId}",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: { params: OrganizationContentAccountParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ContentAccountDisconnectedResponseSchema } },
      description:
        "The account is no longer connected. It can be brought back for two minutes, and is " +
        "deleted at AdaptlyPost after that",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentNotFoundResponse,
  },
});

export const organizationContentAccountDisconnectHandler: RouteHandler<
  typeof organizationContentAccountDisconnectRoute,
  AppEnv
> = async (c) => {
  const { accountId: id, organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireContentOf(organizationId, userId);
  const scheduledPosts = await contentAccountService.disconnect({ id, organizationId });

  return c.json({ success: true, data: { scheduledPosts } }, httpStatus.OK);
};
