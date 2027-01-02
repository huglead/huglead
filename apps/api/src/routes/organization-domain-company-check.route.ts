import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import {
  ErrorResponseSchema,
  SuccessResponseSchema,
  toSuccessResponseDto,
} from "@huglead/shared/dtos";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireDomainBuyer } from "../middlewares/mailbox.middleware.js";
import { domainService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationAdminOnlyResponse,
  organizationDomainNotFoundResponse,
  organizationDomainUnavailableResponse,
  OrganizationIdParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationDomainCompanyCheckRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/domains/company-check",
  middleware: [userLimiter(time.ONE_MINUTE, 10)],
  request: { params: OrganizationIdParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: SuccessResponseSchema } },
      description:
        "A person at Huglead checks the company, unless the caller's login email is on its " +
        "website or a check is there already",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
    [httpStatus.NOT_FOUND]: organizationDomainNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The organization has no website to check",
    },
    [httpStatus.SERVICE_UNAVAILABLE]: organizationDomainUnavailableResponse,
  },
});

export const organizationDomainCompanyCheckHandler: RouteHandler<
  typeof organizationDomainCompanyCheckRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  await domainService.requestCheck(await requireDomainBuyer(c, organizationId));

  return c.json(toSuccessResponseDto(), httpStatus.OK);
};
