import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { MessageStyleResponseSchema } from "@huglead/shared/dtos";
import { SaveMessageStyleBodySchema } from "@huglead/shared/validators";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireOrganizationActionOf } from "../middlewares/organization.middleware.js";
import { messageStyleService } from "../services/index.js";
import {
  CampaignQuerySchema,
  invalidRequestResponse,
  organizationAdminOnlyResponse,
  organizationCampaignNotFoundResponse,
  OrganizationIdParamsSchema,
  organizationProductBuildingResponse,
  organizationRestrictedResponse,
} from "./organization-route-common.js";

export const organizationMessageStyleSaveRoute = createRoute({
  method: "put",
  path: "/api/organizations/{organizationId}/messages",
  middleware: [userLimiter(time.TEN_SECONDS, 10)],
  request: {
    params: OrganizationIdParamsSchema,
    query: CampaignQuerySchema,
    body: {
      content: { "application/json": { schema: SaveMessageStyleBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: MessageStyleResponseSchema } },
      description: "The saved choice. Messages marked as sent never change",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationRestrictedResponse,
    [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
    [httpStatus.NOT_FOUND]: organizationCampaignNotFoundResponse,
    [httpStatus.CONFLICT]: organizationProductBuildingResponse,
  },
});

export const organizationMessageStyleSaveHandler: RouteHandler<
  typeof organizationMessageStyleSaveRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  await requireOrganizationActionOf("changeMessages", organizationId, requireUser(c).id);

  const { campaign } = c.req.valid("query");
  const data = await messageStyleService.save(organizationId, c.req.valid("json"), campaign);

  return c.json({ success: true as const, data }, httpStatus.OK);
};
