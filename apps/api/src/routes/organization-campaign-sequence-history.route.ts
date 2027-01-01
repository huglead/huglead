import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ChangedSequenceResponseSchema, type SequenceDto } from "@huglead/shared/dtos";
import { SequenceVersionBodySchema } from "@huglead/shared/validators";
import { keepAlive } from "../lib/background.js";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireSequenceOf } from "../middlewares/sequence.middleware.js";
import { sequenceService } from "../services/index.js";
import type { SequenceStepBack } from "../services/sequence.service.js";
import {
  invalidRequestResponse,
  organizationAdminOnlyResponse,
  OrganizationCampaignParamsSchema,
  organizationSequenceConflictResponse,
  organizationSequenceNotFoundResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

const request = {
  params: OrganizationCampaignParamsSchema,
  body: {
    content: { "application/json": { schema: SequenceVersionBodySchema } },
    required: true,
  },
} as const;

const refusals = {
  [httpStatus.BAD_REQUEST]: invalidRequestResponse,
  [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
  [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
  [httpStatus.NOT_FOUND]: organizationSequenceNotFoundResponse,
  [httpStatus.CONFLICT]: organizationSequenceConflictResponse,
};

async function travel(
  kind: "redo" | "undo",
  userId: string,
  step: SequenceStepBack,
): Promise<SequenceDto> {
  await requireSequenceOf("changeSequence", step.organizationId, userId);
  return keepAlive(sequenceService[kind](step));
}

export const organizationCampaignSequenceUndoRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/campaigns/{campaignId}/sequence/undo",
  middleware: [userLimiter(time.TEN_SECONDS, 60)],
  request,
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ChangedSequenceResponseSchema } },
      description:
        "The steps as they were before the last change, or unchanged when there was none",
    },
    ...refusals,
  },
});

export const organizationCampaignSequenceUndoHandler: RouteHandler<
  typeof organizationCampaignSequenceUndoRoute,
  AppEnv
> = async (c) => {
  const step = { ...c.req.valid("json"), ...c.req.valid("param") };

  return c.json(
    { success: true, data: await travel("undo", requireUser(c).id, step) },
    httpStatus.OK,
  );
};

export const organizationCampaignSequenceRedoRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/campaigns/{campaignId}/sequence/redo",
  middleware: [userLimiter(time.TEN_SECONDS, 60)],
  request,
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ChangedSequenceResponseSchema } },
      description:
        "The steps with the change that was undone last, or unchanged when there is none",
    },
    ...refusals,
  },
});

export const organizationCampaignSequenceRedoHandler: RouteHandler<
  typeof organizationCampaignSequenceRedoRoute,
  AppEnv
> = async (c) => {
  const step = { ...c.req.valid("json"), ...c.req.valid("param") };

  return c.json(
    { success: true, data: await travel("redo", requireUser(c).id, step) },
    httpStatus.OK,
  );
};
