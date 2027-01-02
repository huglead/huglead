import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { DomainSearchResponseSchema } from "@huglead/shared/dtos";
import { DomainSearchQuerySchema } from "@huglead/shared/validators";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireDomainBuyer } from "../middlewares/mailbox.middleware.js";
import { domainService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationDomainForbiddenResponse,
  organizationDomainNotFoundResponse,
  organizationDomainUnavailableResponse,
  OrganizationIdParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationDomainSearchRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/domains/search",
  middleware: [userLimiter(time.ONE_MINUTE, 5)],
  request: { params: OrganizationIdParamsSchema, query: DomainSearchQuerySchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: DomainSearchResponseSchema } },
      description: "Domains the caller can buy, and whether the one they looked for is one of them",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.FORBIDDEN]: organizationDomainForbiddenResponse,
    [httpStatus.NOT_FOUND]: organizationDomainNotFoundResponse,
    [httpStatus.SERVICE_UNAVAILABLE]: organizationDomainUnavailableResponse,
  },
});

export const organizationDomainSearchHandler: RouteHandler<
  typeof organizationDomainSearchRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { name } = c.req.valid("query");
  const buyer = await requireDomainBuyer(c, organizationId);
  const data = await domainService.search({ ...buyer, name });

  return c.json({ success: true, data }, httpStatus.OK);
};
