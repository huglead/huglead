import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { CompanyDetailsResponseSchema } from "@huglead/shared/dtos";
import { CompanyDetailsQuerySchema } from "@huglead/shared/validators";
import { keepAlive } from "../lib/background.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { companySearchService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationAdminOnlyResponse,
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
  organizationRestrictedResponse,
  withLoggedRefusal,
} from "./organization-route-common.js";
import { requireSetupRequest } from "./organization-setup-request.js";

export const organizationCompanyDetailsRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/companies/details",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: { params: OrganizationIdParamsSchema, query: CompanyDetailsQuerySchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: CompanyDetailsResponseSchema } },
      description:
        "The website, LinkedIn page, X account and logo of that company, each null when not found, or the reason why it was not looked up",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationRestrictedResponse,
    [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
  },
});

export const organizationCompanyDetailsHandler: RouteHandler<
  typeof organizationCompanyDetailsRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { domain = null, linkedinUrl = null, name } = c.req.valid("query");
  const request = await requireSetupRequest(c, organizationId);
  const data = withLoggedRefusal(
    await keepAlive(companySearchService.findDetails(request, { domain, linkedinUrl, name })),
  );

  return c.json({ success: true, data }, httpStatus.OK);
};
