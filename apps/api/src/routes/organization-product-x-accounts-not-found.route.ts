import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { repositories } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, XAccountsNotFoundResponseSchema } from "@huglead/shared/dtos";
import { xAccountsNotFound } from "../engine/profile/x-accounts-not-found.js";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requirePaidOrganizationActionOf } from "../middlewares/organization.middleware.js";
import {
  OrganizationIdParamsSchema,
  organizationNotFoundResponse,
  organizationRestrictedResponse,
} from "./organization-route-common.js";

export const organizationProductXAccountsNotFoundRoute = createRoute({
  method: "get",
  path: "/api/organizations/{organizationId}/product/x-accounts-not-found",
  middleware: [userLimiter(time.ONE_SECOND * 5, 30)],
  request: { params: OrganizationIdParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: XAccountsNotFoundResponseSchema } },
      description: "The saved X accounts that X doesn't know, in lower case and without the @",
    },
    [httpStatus.BAD_REQUEST]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "Invalid request",
    },
    [httpStatus.PAYMENT_REQUIRED]: organizationRestrictedResponse,
    [httpStatus.NOT_FOUND]: organizationNotFoundResponse,
  },
});

export const organizationProductXAccountsNotFoundHandler: RouteHandler<
  typeof organizationProductXAccountsNotFoundRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  await requirePaidOrganizationActionOf("readProduct", organizationId, requireUser(c).id);
  const product = await repositories.product.findByOrganizationId(organizationId);
  const data =
    product?.status === "ready" ? await xAccountsNotFound(product) : { own: [], competitors: [] };

  return c.json({ success: true as const, data }, httpStatus.OK);
};
