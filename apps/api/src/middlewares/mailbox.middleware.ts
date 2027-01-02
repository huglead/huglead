import { errors, httpStatus } from "@huglead/shared/constants";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { isInboxkitSetUp } from "../engine/vendors/inboxkit.js";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { areMailboxesOn } from "../lib/feature-flags.js";
import { requirePaidOrganizationActionOf } from "./organization.middleware.js";

export interface DomainBuyer {
  organizationId: string;
  userId: string;
}

export async function requireDomainBuyer(
  c: Context<AppEnv>,
  organizationId: string,
): Promise<DomainBuyer> {
  const { id: userId } = requireUser(c);

  if (!(await areMailboxesOn(userId))) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  if (!isInboxkitSetUp()) {
    throw new HTTPException(httpStatus.SERVICE_UNAVAILABLE, {
      message: errors.SERVICE_UNAVAILABLE,
    });
  }

  await requirePaidOrganizationActionOf("buyDomain", organizationId, userId);
  return { organizationId, userId };
}
