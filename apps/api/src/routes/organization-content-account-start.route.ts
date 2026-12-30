import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ContentLinkResponseSchema, ErrorResponseSchema } from "@huglead/shared/dtos";
import { StartContentAccountBodySchema } from "@huglead/shared/validators";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { requireContentOf } from "../middlewares/content.middleware.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { contentAccountService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationContentNotFoundResponse,
  organizationContentUnavailableResponse,
  OrganizationIdParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

export const organizationContentAccountStartRoute = createRoute({
  method: "post",
  path: "/api/organizations/{organizationId}/content/accounts",
  middleware: [userLimiter(time.ONE_MINUTE, 10)],
  request: {
    params: OrganizationIdParamsSchema,
    body: {
      content: { "application/json": { schema: StartContentAccountBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ContentLinkResponseSchema } },
      description: "Where the caller logs in to connect an account, or one that is signed out",
    },
    [httpStatus.BAD_REQUEST]: invalidRequestResponse,
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationContentNotFoundResponse,
    [httpStatus.CONFLICT]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The organization has an account on that network already",
    },
    [httpStatus.SERVICE_UNAVAILABLE]: organizationContentUnavailableResponse,
  },
});

export const organizationContentAccountStartHandler: RouteHandler<
  typeof organizationContentAccountStartRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  const { organization } = await requireContentOf(organizationId, userId);
  const link = await contentAccountService.start({
    ...c.req.valid("json"),
    organizationId,
    organizationSlug: organization.slug,
    userId,
  });

  return c.json({ success: true, data: { link } }, httpStatus.OK);
};
