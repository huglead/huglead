import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { repositories } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, KeywordsWithoutRoomResponseSchema } from "@huglead/shared/dtos";
import { keywordsWithoutRoom } from "../engine/profile/keyword-room.js";
import { targetingSessionStart } from "../engine/targeting/targeting-claims.js";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requirePaidOrganizationActionOf } from "../middlewares/organization.middleware.js";
import { findRequestedCampaign } from "../services/requested-campaign.js";
import {
  CampaignQuerySchema,
  organizationCampaignNotFoundResponse,
  OrganizationIdParamsSchema,
  organizationRestrictedResponse,
} from "./organization-route-common.js";

export const organizationProductKeywordsWithoutRoomRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/product/keywords-without-room",
  middleware: [userLimiter(time.ONE_SECOND * 5, 30)],
  request: {
    params: OrganizationIdParamsSchema,
    query: CampaignQuerySchema,
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: KeywordsWithoutRoomResponseSchema } },
      description: "The keywords that are not searched for on a source, which has no room left",
    },
    [httpStatus.BAD_REQUEST]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Invalid request",
    },
    [httpStatus.PAYMENT_REQUIRED]: organizationRestrictedResponse,
    [httpStatus.NOT_FOUND]: organizationCampaignNotFoundResponse,
  },
});

export const organizationProductKeywordsWithoutRoomHandler: RouteHandler<
  typeof organizationProductKeywordsWithoutRoomRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  await requirePaidOrganizationActionOf("readProduct", organizationId, requireUser(c).id);
  const product = await findRequestedCampaign(organizationId, c.req.valid("query").campaign);
  const isKnown =
    product?.status === "ready" && (await targetingSessionStart(product.campaignId)) === null;
  const data = isKnown
    ? await keywordsWithoutRoom(
        product,
        await repositories.productQuery.listByCampaignId(product.campaignId),
      )
    : [];

  return c.json({ success: true as const, data }, httpStatus.OK);
};
