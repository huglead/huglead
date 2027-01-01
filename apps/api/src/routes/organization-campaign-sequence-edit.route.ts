import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ChangedSequenceResponseSchema } from "@huglead/shared/dtos";
import { SequenceVersionBodySchema } from "@huglead/shared/validators";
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

const refusals = {
  [httpStatus.BAD_REQUEST]: invalidRequestResponse,
  [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
  [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
  [httpStatus.NOT_FOUND]: organizationSequenceNotFoundResponse,
  [httpStatus.CONFLICT]: organizationSequenceConflictResponse,
};

export const organizationCampaignSequenceEditRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/campaigns/{campaignId}/sequence/edit",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: { params: OrganizationCampaignParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ChangedSequenceResponseSchema } },
      description:
        "The started sequence, whose steps can be changed now. Nobody goes on until it is done, " +
        "also when somebody else edits it already",
    },
    ...refusals,
  },
});

export const organizationCampaignSequenceEditHandler: RouteHandler<
  typeof organizationCampaignSequenceEditRoute,
  AppEnv
> = async (c) => {
  const owner = c.req.valid("param");
  await requireSequenceOf("changeSequence", owner.organizationId, requireUser(c).id);
  const data = await keepAlive(sequenceService.edit(owner));

  return c.json({ success: true, data }, httpStatus.OK);
};

export const organizationCampaignSequenceDoneRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/campaigns/{campaignId}/sequence/done",
  middleware: [userLimiter(time.ONE_MINUTE, 30)],
  request: {
    params: OrganizationCampaignParamsSchema,
    body: {
      content: { "application/json": { schema: SequenceVersionBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ChangedSequenceResponseSchema } },
      description:
        "The sequence that goes on with its changed steps, or stays paused. It is paused, too, " +
        "when its sender lacks an account that the steps need by now",
    },
    ...refusals,
  },
});

export const organizationCampaignSequenceDoneHandler: RouteHandler<
  typeof organizationCampaignSequenceDoneRoute,
  AppEnv
> = async (c) => {
  const seen = { ...c.req.valid("json"), ...c.req.valid("param") };
  await requireSequenceOf("changeSequence", seen.organizationId, requireUser(c).id);

  return c.json(
    { success: true, data: await keepAlive(sequenceService.done(seen)) },
    httpStatus.OK,
  );
};
