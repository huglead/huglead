import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { errors, httpStatus, launchStage, time } from "@huglead/shared/constants";
import { BetaStartResponseSchema } from "@huglead/shared/dtos";
import { HTTPException } from "hono/http-exception";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { clientIp, userLimiter } from "../middlewares/limiter.middleware.js";
import { requireOrganizationOwner } from "../middlewares/organization.middleware.js";
import { previewService } from "../services/index.js";
import {
  invalidRequestResponse,
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
  organizationOwnerOnlyResponse,
  organizationRestrictedResponse,
  withLoggedRefusal,
} from "./organization-route-common.js";

export const organizationBetaStartRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/beta",
  middleware: [userLimiter(time.TEN_SECONDS, 10)],
  request: { params: OrganizationIdParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: BetaStartResponseSchema } },
      description: "The full search has started, or the reason why it did not",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationRestrictedResponse,
    [httpStatus.FORBIDDEN]: organizationOwnerOnlyResponse,
    [httpStatus.NOT_FOUND]: {
      ...organizationNotFoundResponse,
      description: "Organization not found, caller is not a member, or the beta is over",
    },
  },
});

export const organizationBetaStartHandler: RouteHandler<
  typeof organizationBetaStartRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  await requireOrganizationOwner(c, organizationId);

  if (launchStage !== "beta") {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  const outcome = await previewService.startBeta({
    ipAddress: clientIp(c),
    organizationId,
    user: requireUser(c),
  });

  return c.json({ success: true, data: withLoggedRefusal(outcome) }, httpStatus.OK);
};
