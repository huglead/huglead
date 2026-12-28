import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { CreatedCampaignResponseSchema, ErrorResponseSchema } from "@huglead/shared/dtos";
import { CreateCampaignBodySchema } from "@huglead/shared/validators";
import { keepAlive } from "../lib/background.js";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { clientIp, userLimiter } from "../middlewares/limiter.middleware.js";
import { requirePaidOrganizationActionOf } from "../middlewares/organization.middleware.js";
import { campaignService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationAdminOnlyResponse,
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationCampaignCreateRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/campaigns",
  middleware: [userLimiter(time.ONE_MINUTE, 10)],
  request: {
    params: OrganizationIdParamsSchema,
    body: {
      content: { "application/json": { schema: CreateCampaignBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.CREATED]: {
      content: { "application/json": { schema: CreatedCampaignResponseSchema } },
      description:
        "The new campaign, with whom to look for and the keywords suggested from the profile, " +
        "and the goal and signals of the first campaign. It is `paused` when no more campaigns " +
        "may be active",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description:
        "Another campaign has the name (`CAMPAIGN_NAME_TAKEN`), the organization has as many " +
        "campaigns as it may have (`CAMPAIGN_LIMIT_REACHED`), the profile is being built " +
        "(`PRODUCT_BUILDING`), or the setup is not finished (`CONFLICT`)",
    },
  },
});

export const organizationCampaignCreateHandler: RouteHandler<
  typeof organizationCampaignCreateRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const user = requireUser(c);
  await requirePaidOrganizationActionOf("changeProduct", organizationId, user.id);

  const data = await keepAlive(
    campaignService.create(organizationId, c.req.valid("json"), { ipAddress: clientIp(c), user }),
  );

  return c.json({ success: true, data }, httpStatus.CREATED);
};
