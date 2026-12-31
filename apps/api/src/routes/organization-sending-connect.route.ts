import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, SendingLinkResponseSchema } from "@huglead/shared/dtos";
import { StartSendingConnectionBodySchema } from "@huglead/shared/validators";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireSendingOf } from "../middlewares/sending.middleware.js";
import { sendingService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationIdParamsSchema,
  organizationSendingNotFoundResponse,
  organizationSendingUnavailableResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationSendingConnectRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/sending/connections",
  middleware: [userLimiter(time.ONE_MINUTE, 10)],
  request: {
    params: OrganizationIdParamsSchema,
    body: {
      content: { "application/json": { schema: StartSendingConnectionBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: SendingLinkResponseSchema } },
      description:
        "Where the caller logs in. A signed out account is logged in again, any other login adds one",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationSendingNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The caller's account is connected already, or was just removed at Unipile",
    },
    [httpStatus.SERVICE_UNAVAILABLE]: organizationSendingUnavailableResponse,
  },
});

export const organizationSendingConnectHandler: RouteHandler<
  typeof organizationSendingConnectRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { campaignId, kind } = c.req.valid("json");
  const { id: userId } = requireUser(c);
  const { organization } = await requireSendingOf(organizationId, userId);
  const link = await sendingService.startConnection({
    campaignId,
    kind,
    organizationId,
    organizationSlug: organization.slug,
    userId,
  });

  return c.json({ success: true, data: { link } }, httpStatus.OK);
};
