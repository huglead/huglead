import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { type ContentDto, ContentResponseSchema } from "@huglead/shared/dtos";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireOrganizationMembershipForShellOf } from "../middlewares/organization.middleware.js";
import { contentService, organizationPlanService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
} from "./organization-route-common.js";

export const organizationContentGetRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/content",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: { params: OrganizationIdParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ContentResponseSchema } },
      description:
        "What the organization can post from, and how many drafts it has: `off` when it has no " +
        "plan and no beta",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
  },
});

export const organizationContentGetHandler: RouteHandler<
  typeof organizationContentGetRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  const { access } = await requireOrganizationMembershipForShellOf(organizationId, userId);
  const data: ContentDto =
    organizationPlanService.resolveAccessState(access) === "restricted"
      ? { status: "off" }
      : await contentService.readContent(organizationId);

  return c.json({ success: true, data }, httpStatus.OK);
};
