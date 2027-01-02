import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ChangedSequenceResponseSchema } from "@huglead/shared/dtos";
import { ChangeSequenceBodySchema } from "@huglead/shared/validators";
import { bodyLimit } from "hono/body-limit";
import { httpRequest } from "../constants/http-request.constant.js";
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

export const organizationCampaignSequenceChangeRoute = createRoute({
  method: "put",
  path: "/api/organizations/{organizationId}/campaigns/{campaignId}/sequence/steps",
  middleware: [
    bodyLimit({ maxSize: httpRequest.SEQUENCE_STEPS_LIMIT_BYTES }),
    userLimiter(time.TEN_SECONDS, 60),
  ],
  request: {
    params: OrganizationCampaignParamsSchema,
    body: {
      content: { "application/json": { schema: ChangeSequenceBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ChangedSequenceResponseSchema } },
      description: "The sequence with these steps, a draft or one that is being edited",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
    [httpStatus.NOT_FOUND]: organizationSequenceNotFoundResponse,
    [httpStatus.CONFLICT]: organizationSequenceConflictResponse,
  },
});

export const organizationCampaignSequenceChangeHandler: RouteHandler<
  typeof organizationCampaignSequenceChangeRoute,
  AppEnv
> = async (c) => {
  const { campaignId, organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireSequenceOf("changeSequence", organizationId, userId);
  const data = await keepAlive(
    sequenceService.change({ ...c.req.valid("json"), campaignId, organizationId, userId }),
  );

  return c.json({ success: true, data }, httpStatus.OK);
};
