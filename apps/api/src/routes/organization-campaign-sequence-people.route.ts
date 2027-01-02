import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { LeadInSequenceResponseSchema, PeopleGroupsResponseSchema } from "@huglead/shared/dtos";
import { SequencePeopleQuerySchema } from "@huglead/shared/validators";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireSequenceOf } from "../middlewares/sequence.middleware.js";
import { sequencePeopleService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationCampaignLeadParamsSchema,
  OrganizationCampaignParamsSchema,
  organizationSequenceLeadNotFoundResponse,
  organizationSequenceNotFoundResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationCampaignSequencePeopleRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/campaigns/{campaignId}/sequence/people",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: { params: OrganizationCampaignParamsSchema, query: SequencePeopleQuerySchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: PeopleGroupsResponseSchema } },
      description: "The people at one place of the sequence, 60 of each group at a time",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationSequenceNotFoundResponse,
  },
});

export const organizationCampaignSequencePeopleHandler: RouteHandler<
  typeof organizationCampaignSequencePeopleRoute,
  AppEnv
> = async (c) => {
  const owner = c.req.valid("param");
  await requireSequenceOf("readSequence", owner.organizationId, requireUser(c).id);
  const groups = await sequencePeopleService.list({ ...owner, ...c.req.valid("query") });

  return c.json({ success: true, data: { groups } }, httpStatus.OK);
};

export const organizationCampaignSequenceLeadRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/campaigns/{campaignId}/sequence/leads/{leadId}",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: { params: OrganizationCampaignLeadParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadInSequenceResponseSchema } },
      description: "The way of a lead through the sequence, what happened and what comes next",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationSequenceLeadNotFoundResponse,
  },
});

export const organizationCampaignSequenceLeadHandler: RouteHandler<
  typeof organizationCampaignSequenceLeadRoute,
  AppEnv
> = async (c) => {
  const place = c.req.valid("param");
  await requireSequenceOf("readSequence", place.organizationId, requireUser(c).id);

  return c.json({ success: true, data: await sequencePeopleService.find(place) }, httpStatus.OK);
};
