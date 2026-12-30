import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { NewsResponseSchema } from "@huglead/shared/dtos";
import * as z from "zod";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { requireContentOf } from "../middlewares/content.middleware.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { contentService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentNewsRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/content/news",
  middleware: [userLimiter(time.TEN_SECONDS, 60)],
  request: {
    params: OrganizationIdParamsSchema,
    query: z.object({
      waiting: z
        .literal("true")
        .optional()
        .describe("Asks how a running search goes, and never starts one"),
    }),
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: NewsResponseSchema } },
      description:
        "This week's news about the organization's market. A visit starts a search when the last " +
        "one is over eight hours old",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
  },
});

export const organizationContentNewsHandler: RouteHandler<
  typeof organizationContentNewsRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { waiting } = c.req.valid("query");
  const { id: userId } = requireUser(c);
  await requireContentOf(organizationId, userId);

  const data = await contentService.readNews({
    isWaiting: waiting !== undefined,
    organizationId,
    userId,
  });

  return c.json({ success: true, data }, httpStatus.OK);
};
