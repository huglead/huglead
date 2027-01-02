import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { SequenceResponseSchema } from "@huglead/shared/dtos";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireSequenceOf } from "../middlewares/sequence.middleware.js";
import { sequenceService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationCampaignParamsSchema,
  organizationSequenceNotFoundResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationCampaignSequenceGetRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/campaigns/{campaignId}/sequence",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: { params: OrganizationCampaignParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: SequenceResponseSchema } },
      description: "The campaign's sequence with its steps",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationSequenceNotFoundResponse,
  },
});

export const organizationCampaignSequenceGetHandler: RouteHandler<
  typeof organizationCampaignSequenceGetRoute,
  AppEnv
> = async (c) => {
  const { campaignId, organizationId } = c.req.valid("param");
  await requireSequenceOf("readSequence", organizationId, requireUser(c).id);
  const data = await sequenceService.read(organizationId, campaignId);

  return c.json({ success: true, data }, httpStatus.OK);
};
