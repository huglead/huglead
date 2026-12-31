import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { CompanyLogoResponseSchema } from "@huglead/shared/dtos";
import { CompanyLogoQuerySchema } from "@huglead/shared/validators";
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

export const organizationCompanyLogoRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/companies/logo",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: { params: OrganizationIdParamsSchema, query: CompanyLogoQuerySchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: CompanyLogoResponseSchema } },
      description:
        "The logo of that company from X, LinkedIn or its website, null when none has one, or the reason why it was not looked up",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationRestrictedResponse,
    [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
  },
});

export const organizationCompanyLogoHandler: RouteHandler<
  typeof organizationCompanyLogoRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { domain = null, linkedinUrl = null, name, xHandle = null } = c.req.valid("query");
  const request = await requireSetupRequest(c, organizationId);
  const data = withLoggedRefusal(
    await keepAlive(companySearchService.findLogo(request, { domain, linkedinUrl, name, xHandle })),
  );

  return c.json({ success: true, data }, httpStatus.OK);
};
