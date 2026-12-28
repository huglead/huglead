import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { CampaignResponseSchema, ErrorResponseSchema } from "@huglead/shared/dtos";
import { UpdateCampaignBodySchema } from "@huglead/shared/validators";
import * as z from "zod";
import { requireUser } from "../lib/context.js";
import { factory, type AppEnv } from "../lib/factory.js";
import { JsonTextSchema } from "../lib/json-text.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireOrganizationActionOf } from "../middlewares/organization.middleware.js";
import { campaignService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationAdminOnlyResponse,
  organizationCampaignNotFoundResponse,
  OrganizationCampaignParamsSchema,
  organizationRestrictedResponse,
} from "./organization-route-common.js";

const UpdateCampaignQuerySchema = z.object({
  version: z.coerce
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      "The `version` of the campaign that the changes were made from. The change is refused " +
        "when the campaign is at another one. Omit it to change the campaign whatever its " +
        "version is.",
    ),
});

const SaveTextSchema = JsonTextSchema.pipe(UpdateCampaignBodySchema);

const limitPaidWork = userLimiter(time.TEN_SECONDS, 10);

const paidWorkLimiter = factory.createMiddleware(async (c, next) => {
  const { data } = SaveTextSchema.safeParse(await c.req.text());

  return data?.trackedEvents === undefined ? next() : limitPaidWork(c, next);
});

export const organizationCampaignUpdateRoute = createRoute({
  method: "patch",
  path: "/api/organizations/{organizationId}/campaigns/{campaignId}",
  middleware: [userLimiter(time.TEN_SECONDS, 50), paidWorkLimiter],
  request: {
    params: OrganizationCampaignParamsSchema,
    query: UpdateCampaignQuerySchema,
    body: {
      content: { "application/json": { schema: UpdateCampaignBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: CampaignResponseSchema } },
      description: "Updated campaign",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationRestrictedResponse,
    [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
    [httpStatus.NOT_FOUND]: organizationCampaignNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description:
        "Another campaign has the name (`CAMPAIGN_NAME_TAKEN`), or the profile is being built " +
        "(`PRODUCT_BUILDING`)",
    },
    [httpStatus.PRECONDITION_FAILED]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The campaign is not at the given version any more (`CAMPAIGN_CHANGED`)",
    },
  },
});

export const organizationCampaignUpdateHandler: RouteHandler<
  typeof organizationCampaignUpdateRoute,
  AppEnv
> = async (c) => {
  const { campaignId, organizationId } = c.req.valid("param");
  await requireOrganizationActionOf("changeProduct", organizationId, requireUser(c).id);

  const data = await campaignService.update(
    organizationId,
    campaignId,
    c.req.valid("json"),
    c.req.valid("query").version,
  );

  return c.json({ success: true, data }, httpStatus.OK);
};
