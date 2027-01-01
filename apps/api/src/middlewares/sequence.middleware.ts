import { errors, httpStatus } from "@huglead/shared/constants";
import { HTTPException } from "hono/http-exception";
import { isSequenceOn } from "../lib/feature-flags.js";
import type { OrganizationAction } from "../services/organization-actions.js";
import {
  type OrganizationMembershipWithAccess,
  requirePaidOrganizationActionOf,
} from "./organization.middleware.js";

type SequenceAction = Extract<
  OrganizationAction,
  "changeSequence" | "decideLeads" | "readSequence"
>;

export async function requireSequenceOf(
  action: SequenceAction,
  organizationId: string,
  userId: string,
): Promise<OrganizationMembershipWithAccess> {
  const resolved = await requirePaidOrganizationActionOf(action, organizationId, userId);

  if (!(await isSequenceOn(userId))) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  return resolved;
}
