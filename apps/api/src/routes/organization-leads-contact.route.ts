import type { RouteHandler } from "@hono/zod-openapi";
import { createRoute } from "@hono/zod-openapi";
import { httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, LeadResponseSchema } from "@huglead/shared/dtos";
import { EditLeadContactBodySchema } from "@huglead/shared/validators";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { userLimiter } from "../middlewares/limiter.middleware.js";
import { requirePaidOrganizationActionOf } from "../middlewares/organization.middleware.js";
import { leadService } from "../services/index.js";
import {
  invalidRequestResponse,
  organizationLeadNotFoundResponse,
  OrganizationLeadParamsSchema,
  organizationUnpaidResponse,
} from "./organization-route-common.js";

const LOOKUP_PATH = "/api/organizations/{organizationId}/leads/{leadId}/contact-lookup";

const companyKnownResponse = {
  content: { "application/json": { schema: ErrorResponseSchema } },
  description: "Huglead knows the company itself, so it can't be typed (`CONFLICT`)",
};

export const organizationLeadsContactRoute = createRoute({
  method: "patch",
  path: "/api/organizations/{organizationId}/leads/{leadId}/contact",
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: {
    params: OrganizationLeadParamsSchema,
    body: {
      content: { "application/json": { schema: EditLeadContactBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadResponseSchema } },
      description: "The lead with the typed details, which only its organization sees",
    },
    [httpStatus.BAD_REQUEST]: {
      ...invalidRequestResponse,
      description:
        "Invalid request, or a profile that can't be stored (`INVALID_DATA`, `PROFILE_UNAVAILABLE`)",
    },
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationLeadNotFoundResponse,
    [httpStatus.CONFLICT]: companyKnownResponse,
  },
});

export const organizationLeadsContactHandler: RouteHandler<
  typeof organizationLeadsContactRoute,
  AppEnv
> = async (c) => {
  const { leadId, organizationId } = c.req.valid("param");
  const edits = c.req.valid("json");
  const { id: userId } = requireUser(c);
  await requirePaidOrganizationActionOf("decideLeads", organizationId, userId);
  const data = await leadService.editContact({ leadId, organizationId, userId }, edits);

  return c.json({ success: true, data }, httpStatus.OK);
};

export const organizationLeadsContactLookupRoute = createRoute({
  method: "post",
  path: LOOKUP_PATH,
  middleware: [userLimiter(time.ONE_MINUTE, 10)],
  request: {
    params: OrganizationLeadParamsSchema,
    body: {
      content: { "application/json": { schema: EditLeadContactBodySchema } },
      required: true,
    },
  },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadResponseSchema } },
      description:
        "The lead, with a search running when one was due. The same details are searched once " +
        "in 90 days",
    },
    [httpStatus.BAD_REQUEST]: {
      ...invalidRequestResponse,
      description:
        "Invalid request, a profile that can't be stored, or too little to search for, which is " +
        "always so for a lead from Reddit (`INVALID_DATA`, `PROFILE_UNAVAILABLE`, " +
        "`CONTACT_DETAILS_NEEDED`)",
    },
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationLeadNotFoundResponse,
    [httpStatus.CONFLICT]: companyKnownResponse,
  },
});

export const organizationLeadsContactLookupHandler: RouteHandler<
  typeof organizationLeadsContactLookupRoute,
  AppEnv
> = async (c) => {
  const { leadId, organizationId } = c.req.valid("param");
  const details = c.req.valid("json");
  const { id: userId } = requireUser(c);
  await requirePaidOrganizationActionOf("decideLeads", organizationId, userId);
  const data = await leadService.findContact({ leadId, organizationId, userId }, details);

  return c.json({ success: true, data }, httpStatus.OK);
};

export const organizationLeadsRemoveContactRoute = createRoute({
  method: "delete",
  path: LOOKUP_PATH,
  middleware: [userLimiter(time.ONE_MINUTE, 60)],
  request: { params: OrganizationLeadParamsSchema },
  responses: {
    [httpStatus.OK]: {
      content: { "application/json": { schema: LeadResponseSchema } },
      description: "The lead without the person a search found; typed details stay",
    },
    [httpStatus.PAYMENT_REQUIRED]: organizationUnpaidResponse,
    [httpStatus.NOT_FOUND]: organizationLeadNotFoundResponse,
  },
});

export const organizationLeadsRemoveContactHandler: RouteHandler<
  typeof organizationLeadsRemoveContactRoute,
  AppEnv
> = async (c) => {
  const { leadId, organizationId } = c.req.valid("param");
  const { id: userId } = requireUser(c);
  await requirePaidOrganizationActionOf("decideLeads", organizationId, userId);
  const data = await leadService.removeContact({ leadId, organizationId, userId });

  return c.json({ success: true, data }, httpStatus.OK);
};
