import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { SuccessResponseSchema, toSuccessResponseDto } from "@huglead/shared/dtos";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireDisconnectOf } from "../middlewares/sending.middleware.js";
import { sendingService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationSendingConnectionParamsSchema,
  organizationSendingNotFoundResponse,
  organizationSendingUnavailableResponse,
} from "./organization-route-common.js";

export const organizationSendingDisconnectRoute = createRoute({
  method: "delete",
  path: "/api/organizations/{organizationId}/sending/connections/{connectionId}",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: { params: OrganizationSendingConnectionParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: SuccessResponseSchema } },
      description:
        "The caller's account is no longer connected, with or without a plan. It is deleted at " +
        "Unipile right after, or by a morning run when Unipile doesn't answer",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.NOT_FOUND]: organizationSendingNotFoundResponse,
    [httpStatus.SERVICE_UNAVAILABLE]: organizationSendingUnavailableResponse,
  },
});

export const organizationSendingDisconnectHandler: RouteHandler<
  typeof organizationSendingDisconnectRoute,
  AppEnv
> = async (c) => {
  const { connectionId, organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireDisconnectOf(organizationId, userId);
  await sendingService.disconnect({ connectionId, organizationId, userId });

  return c.json(toSuccessResponseDto(), httpStatus.OK);
};
