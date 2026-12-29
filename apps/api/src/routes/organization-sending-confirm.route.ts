import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import {
  ErrorResponseSchema,
  SuccessResponseSchema,
  toSuccessResponseDto,
} from "@huglead/shared/dtos";
import { ConfirmSendingConnectionBodySchema } from "@huglead/shared/validators";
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

export const organizationSendingConfirmRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/sending/connections/confirm",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationIdParamsSchema,
    body: {
      content: { "application/json": { schema: ConfirmSendingConnectionBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: SuccessResponseSchema } },
      description:
        "The caller is back from this login. The account is connected once Unipile named the same one",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationSendingNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The login is over, a newer one replaced it, or it named another account",
    },
    [httpStatus.SERVICE_UNAVAILABLE]: organizationSendingUnavailableResponse,
  },
});

export const organizationSendingConfirmHandler: RouteHandler<
  typeof organizationSendingConfirmRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireSendingOf(organizationId, userId);
  await sendingService.confirmConnection({
    ...c.req.valid("json"),
    organizationId,
    userId,
  });

  return c.json(toSuccessResponseDto(), httpStatus.OK);
};
