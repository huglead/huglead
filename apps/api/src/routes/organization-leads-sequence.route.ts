import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, LeadInSequenceResponseSchema } from "@huglead/shared/dtos";
import { LeadSequenceBodySchema } from "@huglead/shared/validators";
import { keepAlive } from "../lib/background.js";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireSequenceOf } from "../middlewares/sequence.middleware.js";
import { sequencePeopleService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationLeadParamsSchema,
  organizationSequenceLeadNotFoundResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationLeadsSequenceRoute = createRoute({
  method: "put",
  path: "/api/organizations/{organizationId}/leads/{leadId}/sequence",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: {
    params: OrganizationLeadParamsSchema,
    body: {
      content: { "application/json": { schema: LeadSequenceBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadInSequenceResponseSchema } },
      description:
        "The lead, whom nothing of the sequence goes out to any more, or back on the step where " +
        "they were. One who was through already is answered unchanged",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationSequenceLeadNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description:
        "It can't be taken back: more than a minute passed, somebody writes to the lead by hand, " +
        "or the lead is through (`CONFLICT`)",
    },
  },
});

export const organizationLeadsSequenceHandler: RouteHandler<
  typeof organizationLeadsSequenceRoute,
  AppEnv
> = async (c) => {
  const lead = c.req.valid("param");
  await requireSequenceOf("decideLeads", lead.organizationId, requireUser(c).id);
  const data = await keepAlive(
    sequencePeopleService.setStopped({ ...lead, ...c.req.valid("json") }),
  );

  return c.json({ success: true, data }, httpStatus.OK);
};
