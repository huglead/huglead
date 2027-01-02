import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { type SequencesDto, SequencesResponseSchema } from "@huglead/shared/dtos";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { isSequenceOn } from "../lib/feature-flags.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireOrganizationMembershipForShellOf } from "../middlewares/organization.middleware.js";
import { sequenceService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
} from "./organization-route-common.js";

export const organizationSequenceListRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/sequences",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: { params: OrganizationIdParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: SequencesResponseSchema } },
      description:
        "How the sequence of each campaign is doing: `off` when the feature isn't on for the " +
        "caller",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
  },
});

export const organizationSequenceListHandler: RouteHandler<
  typeof organizationSequenceListRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requireOrganizationMembershipForShellOf(organizationId, userId);
  const data: SequencesDto = (await isSequenceOn(userId))
    ? { status: "on", campaigns: await sequenceService.listOfOrganization(organizationId) }
    : { status: "off" };

  return c.json({ success: true, data }, httpStatus.OK);
};
