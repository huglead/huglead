import { errors, httpStatus } from "@huglead/shared/constants";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { isUnipileSetUp } from "../engine/vendors/unipile.js";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { type FlagUser, isFeatureOn } from "../lib/feature-flags.js";
import type { LeadViewer } from "../services/lead-message.service.js";
import {
  type OrganizationMembershipWithAccess,
  requireOrganizationMembershipForShellOf,
  requirePaidOrganizationActionOf,
} from "./organization.middleware.js";

async function requireSendingOn(user: FlagUser): Promise<void> {
  if (!(await isFeatureOn("send-from-huglead", user))) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  if (!isUnipileSetUp()) {
    throw new HTTPException(httpStatus.SERVICE_UNAVAILABLE, {
      message: errors.SERVICE_UNAVAILABLE,
    });
  }
}

export async function requireSendingOf(
  organizationId: string,
  user: FlagUser,
): Promise<OrganizationMembershipWithAccess> {
  const resolved = await requirePaidOrganizationActionOf("decideLeads", organizationId, user.id);
  await requireSendingOn(user);

  return resolved;
}

export async function requireLeadViewer(
  c: Context<AppEnv>,
  { leadId, organizationId }: Omit<LeadViewer, "userId">,
): Promise<LeadViewer> {
  const user = requireUser(c);
  await requireSendingOf(organizationId, user);

  return { leadId, organizationId, userId: user.id };
}

export async function requireDisconnectOf(organizationId: string, user: FlagUser): Promise<void> {
  await requireOrganizationMembershipForShellOf(organizationId, user.id);
  await requireSendingOn(user);
}
