import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import {
  ErrorResponseSchema,
  ProductResponseSchema,
  toProductDto,
  type ProductDto,
} from "@huglead/shared/dtos";
import { UpdateProductBodySchema, type UpdateProductBody } from "@huglead/shared/validators";
import * as z from "zod";
import { setupIssueOf } from "../engine/preview/setup-failure.js";
import { requireUser } from "../lib/context.js";
import { factory, type AppEnv } from "../lib/factory.js";
import { JsonTextSchema } from "../lib/json-text.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requireOrganizationActionOf } from "../middlewares/organization.middleware.js";
import { productService } from "../services/index.js";
import {
  organizationAdminOnlyResponse,
  OrganizationIdParamsSchema,
  organizationProductBuildingResponse,
  organizationProductMissingResponse,
  organizationRestrictedResponse,
} from "./organization-route-common.js";

const UpdateProductQuerySchema = z.object({
  version: z.coerce
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      "The `version` of the product that the changes were made from. The change is refused when " +
        "the product is at another one. Omit it to change the product whatever its version is.",
    ),
});

const SaveTextSchema = JsonTextSchema.pipe(UpdateProductBodySchema);

const limitPaidWork = userLimiter(time.TEN_SECONDS, 10);

const paidWorkLimiter = factory.createMiddleware(async (c, next) => {
  const { data } = SaveTextSchema.safeParse(await c.req.text());
  const startsPaidWork = data?.ownAccounts !== undefined || data?.trackedEvents !== undefined;

  return startsPaidWork ? limitPaidWork(c, next) : next();
});

export const organizationProductUpdateRoute = createRoute({
  method: "patch",
  path: "/api/organizations/{organizationId}/product",
  middleware: [userLimiter(time.TEN_SECONDS, 50), paidWorkLimiter],
  request: {
    params: OrganizationIdParamsSchema,
    query: UpdateProductQuerySchema,
    body: {
      content: { "application/json": { schema: UpdateProductBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: ProductResponseSchema } },
      description: "Updated product",
    },
    [httpStatus.BAD_REQUEST]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description:
        "Invalid request, or a website that is not public (`WEBSITE_NOT_PUBLIC`) or was not " +
        "found (`WEBSITE_NOT_FOUND`)",
    },
    [httpStatus.PAYMENT_REQUIRED]: {
      ...organizationRestrictedResponse,
      description:
        "The organization has no active subscription, and the caller is not its owner or changes " +
        "the website before the first payment",
    },
    [httpStatus.FORBIDDEN]: organizationAdminOnlyResponse,
    [httpStatus.NOT_FOUND]: organizationProductMissingResponse,
    [httpStatus.CONFLICT]: organizationProductBuildingResponse,
    [httpStatus.PRECONDITION_FAILED]: {
      content: { "application/json": { schema: ErrorResponseSchema } },
      description: "The product is not at the given version any more (`PRODUCT_CHANGED`)",
    },
  },
});

export async function updateOrganizationProduct(
  userId: string,
  organizationId: string,
  body: UpdateProductBody,
  seenVersion?: number,
): Promise<ProductDto> {
  await requireOrganizationActionOf("changeProduct", organizationId, userId);

  const product = await productService.updateOfOrganization(organizationId, body, {
    isAsSeen: ({ version }) => seenVersion === undefined || version === seenVersion,
  });

  return toProductDto(product, await setupIssueOf(product));
}

export const organizationProductUpdateHandler: RouteHandler<
  typeof organizationProductUpdateRoute,
  AppEnv
> = async (c) => {
  const { organizationId } = c.req.valid("param");
  const data = await updateOrganizationProduct(
    requireUser(c).id,
    organizationId,
    c.req.valid("json"),
    c.req.valid("query").version,
  );

  return c.json({ success: true, data }, httpStatus.OK);
};
