import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { CampaignListResponseSchema } from "@huglead/shared/dtos";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireOrganizationActionOf } from "../middlewares/organization.middleware.js";
import { campaignService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
  organizationRestrictedResponse,
} from "./organization-route-common.js";

export const organizationCampaignListRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/campaigns",
  middleware: [userLimiter(time.ONE_SECOND * 5, 30)],
  request: { params: OrganizationIdParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: CampaignListResponseSchema } },
      description:
        "The organization's campaigns, oldest first, and how many of them may be active at a " +
        "time, null for no limit",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationRestrictedResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
  },
});

export const organizationCampaignListHandler: RouteHandler<
  typeof organizationCampaignListRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  await requireOrganizationActionOf("readProduct", organizationId, requireUser(c).id);
  const data = await campaignService.listOfOrganization(organizationId);

  return c.json({ success: true, data }, httpStatus.OK);
};
