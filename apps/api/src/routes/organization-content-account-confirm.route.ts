import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import {
  ErrorResponseSchema,
  SuccessResponseSchema,
  toSuccessResponseDto,
} from "@huglead/shared/dtos";
import { ConfirmContentAccountBodySchema } from "@huglead/shared/validators";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { requireContentOf } from "../middlewares/content.middleware.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { contentAccountService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationContentNotFoundResponse,
  organizationContentUnavailableResponse,
  OrganizationIdParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentAccountConfirmRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/content/accounts/confirm",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationIdParamsSchema,
    body: {
      content: { "application/json": { schema: ConfirmContentAccountBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: SuccessResponseSchema } },
      description: "The account the caller logged in to is connected to the organization",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description:
        "Nothing was connected, and the answer never says why, or the caller has to log in once " +
        "more (`CONNECT_AGAIN`)",
    },
    [httpStatus.SERVICE_UNAVAILABLE]: organizationContentUnavailableResponse,
  },
});

export const organizationContentAccountConfirmHandler: RouteHandler<
  typeof organizationContentAccountConfirmRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireContentOf(organizationId, userId);
  await contentAccountService.confirm({ ...c.req.valid("json"), organizationId, userId });

  return c.json(toSuccessResponseDto(), httpStatus.OK);
};
