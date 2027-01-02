import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { DomainBoughtResponseSchema, ErrorResponseSchema } from "@huglead/shared/dtos";
import { BuyDomainBodySchema } from "@huglead/shared/validators";
import { keepAlive } from "../lib/background.js";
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

export const organizationDomainBuyRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/domains",
  middleware: [userLimiter(time.ONE_MINUTE, 10)],
  request: {
    params: OrganizationIdParamsSchema,
    body: { content: { "application/json": { schema: BuyDomainBodySchema } }, required: true },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: DomainBoughtResponseSchema } },
      description: "The domain is ordered: `registering`, or `checking` when the answer got lost",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.FORBIDDEN]: organizationDomainForbiddenResponse,
    [httpStatus.NOT_FOUND]: organizationDomainNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description:
        "Nothing was bought: the domain is taken (`DOMAIN_TAKEN`), or the organization or the " +
        "caller has one already (`DOMAIN_LIMIT_REACHED`)",
    },
    [httpStatus.SERVICE_UNAVAILABLE]: organizationDomainUnavailableResponse,
  },
});

export const organizationDomainBuyHandler: RouteHandler<
  typeof organizationDomainBuyRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { name } = c.req.valid("json");
  const buyer = await requireDomainBuyer(c, organizationId);
  const data = await keepAlive(domainService.buy({ ...buyer, name }));

  return c.json({ success: true, data }, httpStatus.OK);
};
