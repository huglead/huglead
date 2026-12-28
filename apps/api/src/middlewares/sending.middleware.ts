import { errors, httpStatus } from "@huglead/shared/constants";
import { HTTPException } from "hono/http-exception";
import { isUnipileSetUp } from "../engine/vendors/unipile.js";
import { type FlagUser, isFeatureOn } from "../lib/feature-flags.js";
import {
  type OrganizationMembershipWithAccess,
  requirePaidOrganizationActionOf,
} from "./organization.middleware.js";

export async function requireSendingOf(
  organizationId: string,
  user: FlagUser,
): Promise<OrganizationMembershipWithAccess> {
  const resolved = await requirePaidOrganizationActionOf("decideLeads", organizationId, user.id);

  if (!(await isFeatureOn("send-from-huglead", user))) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  if (!isUnipileSetUp()) {
    throw new HTTPException(httpStatus.SERVICE_UNAVAILABLE, {
      message: errors.SERVICE_UNAVAILABLE,
    });
  }

  return resolved;
}
