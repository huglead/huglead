import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import {
  ErrorResponseSchema,
  SuccessResponseSchema,
  toSuccessResponseDto,
} from "@huglead/shared/dtos";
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

export const organizationContentAccountRestoreRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/content/accounts/{accountId}/restore",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: { params: OrganizationContentAccountParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: SuccessResponseSchema } },
      description: "The account that was just disconnected is connected again",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description:
        "It is too late, another account took its place, or who connected it left the organization",
    },
  },
});

export const organizationContentAccountRestoreHandler: RouteHandler<
  typeof organizationContentAccountRestoreRoute,
  AppEnv
> = async (c) => {
  const { accountId: id, organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireContentOf(organizationId, userId);
  await contentAccountService.restore({ id, organizationId });

  return c.json(toSuccessResponseDto(), httpStatus.OK);
};
