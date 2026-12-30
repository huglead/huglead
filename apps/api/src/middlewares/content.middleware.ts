import { errors, httpStatus } from "@huglead/shared/constants";
import { HTTPException } from "hono/http-exception";
import { isFeatureOn } from "../lib/feature-flags.js";
import {
  type OrganizationMembershipWithAccess,
  requirePaidOrganizationActionOf,
} from "./organization.middleware.js";

export async function requireContentOf(
  organizationId: string,
  userId: string,
): Promise<OrganizationMembershipWithAccess> {
  const resolved = await requirePaidOrganizationActionOf("publishContent", organizationId, userId);

  if (!(await isFeatureOn("free-content", userId))) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  return resolved;
}
