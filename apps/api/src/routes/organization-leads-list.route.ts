import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, leadSearch, leadSortDirections, time } from "@huglead/shared/constants";
import {
  AiScoreLevelSchema,
  LeadListResponseSchema,
  LeadSortSchema,
  ShownLeadStatusSchema,
  SignalSourceSchema,
  SortDirectionSchema,
} from "@huglead/shared/dtos";
import * as z from "zod";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requirePaidOrganizationActionOf } from "../middlewares/organization.middleware.js";
import { leadService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

const MAX_CHOICES = 50;

function listOf<T extends string>(option: z.ZodType<T, string>) {
  return z
    .string()
    .transform((values) => [...new Set(values.split(","))])
    .pipe(z.array(option).max(MAX_CHOICES))
    .default([]);
}

export const organizationLeadsListRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/leads",
  middleware: [userLimiter(time.TEN_SECONDS, 60)],
  request: {
    params: OrganizationIdParamsSchema,
    query: z.object({
      campaign: listOf(z.uuid()),
      dir: SortDirectionSchema.optional(),
      page: z.coerce.number().int().positive().default(1),
      q: z.string().max(leadSearch.MAX_LENGTH).default(""),
      score: listOf(AiScoreLevelSchema),
      sort: LeadSortSchema.default("score"),
      source: listOf(SignalSourceSchema),
      status: listOf(ShownLeadStatusSchema),
    }),
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadListResponseSchema } },
      description:
        "One page of the leads that fit, best score first unless sorted otherwise; without a status, all but rejected and hidden ones",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
  },
});

export const organizationLeadsListHandler: RouteHandler<
  typeof organizationLeadsListRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const {
    campaign: campaignIds,
    dir,
    page,
    q: search,
    score: scores,
    sort,
    source: sources,
    status: statuses,
  } = c.req.valid("query");
  const { id: userId } = requireUser(c);
  await requirePaidOrganizationActionOf("readLeads", organizationId, userId);

  const data = await leadService.list({
    campaignIds,
    direction: dir ?? leadSortDirections[sort],
    organizationId,
    page,
    scores,
    search,
    sort,
    sources,
    statuses,
    userId,
  });

  return c.json({ success: true, data }, httpStatus.OK);
};
