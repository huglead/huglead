import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, PickedSequenceResponseSchema } from "@huglead/shared/dtos";
import { PickSequenceBodySchema } from "@huglead/shared/validators";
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
  organizationSequenceNotFoundResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationCampaignSequencePickRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/campaigns/{campaignId}/sequence",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationCampaignParamsSchema,
    body: {
      content: { "application/json": { schema: PickSequenceBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: PickedSequenceResponseSchema } },
      description:
        "The draft with the steps of the ready-made sequence, or unchanged when it was picked " +
        "already",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
    [httpStatus.NOT_FOUND]: organizationSequenceNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description:
        "Somebody else changed the steps since that version (`SEQUENCE_CHANGED`), or the " +
        "sequence was started (`SEQUENCE_STARTED`)",
    },
  },
});

export const organizationCampaignSequencePickHandler: RouteHandler<
  typeof organizationCampaignSequencePickRoute,
  AppEnv
> = async (c) => {
  const { campaignId, organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireSequenceOf("changeSequence", organizationId, userId);
  const data = await keepAlive(
    sequenceService.pick({ ...c.req.valid("json"), campaignId, organizationId, userId }),
  );

  return c.json({ success: true, data }, httpStatus.OK);
};
