import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { KeywordSuggestionsResponseSchema, toProductDto } from "@huglead/shared/dtos";
import { keepAlive } from "../lib/background.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { keywordIdeasService } from "../services/index.js";
import {
  CampaignQuerySchema,
  invalidRequestResponse,
  organizationAdminOnlyResponse,
  organizationCampaignNotFoundResponse,
  OrganizationIdParamsSchema,
  organizationRestrictedResponse,
  withLoggedRefusal,
} from "./organization-route-common.js";
import { requireSetupRequest } from "./organization-setup-request.js";

export const organizationProductKeywordSuggestionsRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/product/keyword-suggestions",
  middleware: [userLimiter(time.ONE_MINUTE, 10)],
  request: { params: OrganizationIdParamsSchema, query: CampaignQuerySchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: KeywordSuggestionsResponseSchema } },
      description:
        "The product with its new keyword suggestions, or the reason why none were looked for",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationRestrictedResponse,
    [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
    [httpStatus.NOT_FOUND]: organizationCampaignNotFoundResponse,
  },
});

export const organizationProductKeywordSuggestionsHandler: RouteHandler<
  typeof organizationProductKeywordSuggestionsRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { campaign: campaignId } = c.req.valid("query");
  const request = { ...(await requireSetupRequest(c, organizationId)), campaignId };
  const outcome = withLoggedRefusal(await keepAlive(keywordIdeasService.suggest(request)));
  const data =
    outcome.status === "found" ? { ...outcome, product: toProductDto(outcome.product) } : outcome;

  return c.json({ success: true, data }, httpStatus.OK);
};
