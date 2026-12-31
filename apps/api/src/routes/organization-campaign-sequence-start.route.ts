import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ChangedSequenceResponseSchema } from "@huglead/shared/dtos";
import { StartSequenceBodySchema } from "@huglead/shared/validators";
import { keepAlive } from "../lib/background.js";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireSequenceOf } from "../middlewares/sequence.middleware.js";
import { sequenceService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationAdminOnlyResponse,
  OrganizationCampaignParamsSchema,
  organizationSequenceConflictResponse,
  organizationSequenceNotFoundResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationCampaignSequenceStartRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/campaigns/{campaignId}/sequence/start",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationCampaignParamsSchema,
    body: {
      content: { "application/json": { schema: StartSequenceBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ChangedSequenceResponseSchema } },
      description: "The running sequence, sent from the accounts of the caller",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
    [httpStatus.NOT_FOUND]: organizationSequenceNotFoundResponse,
    [httpStatus.CONFLICT]: organizationSequenceConflictResponse,
  },
});

export const organizationCampaignSequenceStartHandler: RouteHandler<
  typeof organizationCampaignSequenceStartRoute,
  AppEnv
> = async (c) => {
  const { campaignId, organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireSequenceOf("changeSequence", organizationId, userId);
  const data = await keepAlive(
    sequenceService.start({ ...c.req.valid("json"), campaignId, organizationId, userId }),
  );

  return c.json({ success: true, data }, httpStatus.OK);
};
