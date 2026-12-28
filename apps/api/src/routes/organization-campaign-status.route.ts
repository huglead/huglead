import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { CampaignResponseSchema, ErrorResponseSchema } from "@huglead/shared/dtos";
import { SetCampaignStatusBodySchema } from "@huglead/shared/validators";
import { keepAlive } from "../lib/background.js";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requirePaidOrganizationActionOf } from "../middlewares/organization.middleware.js";
import { campaignService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationAdminOnlyResponse,
  organizationCampaignNotFoundResponse,
  OrganizationCampaignParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationCampaignStatusRoute = createRoute({
  method: "put",
  path: "/api/organizations/{organizationId}/campaigns/{campaignId}/status",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationCampaignParamsSchema,
    body: {
      content: { "application/json": { schema: SetCampaignStatusBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: CampaignResponseSchema } },
      description: "The campaign with its new status, or unchanged when it already had it",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
    [httpStatus.NOT_FOUND]: organizationCampaignNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description:
        "As many campaigns are active as may be (`ACTIVE_CAMPAIGN_LIMIT_REACHED`), the profile " +
        "is being built (`PRODUCT_BUILDING`), or the setup is not finished (`CONFLICT`)",
    },
  },
});

export const organizationCampaignStatusHandler: RouteHandler<
  typeof organizationCampaignStatusRoute,
  AppEnv
> = async (c) => {
  const { campaignId, organizationId } = c.req.valid("param");
  await requirePaidOrganizationActionOf("changeProduct", organizationId, requireUser(c).id);

  const { status } = c.req.valid("json");
  const data = await keepAlive(campaignService.changeStatus(organizationId, campaignId, status));

  return c.json({ success: true, data }, httpStatus.OK);
};
