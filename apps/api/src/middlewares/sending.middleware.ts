import { errors, httpStatus } from "@huglead/shared/constants";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { isUnipileSetUp } from "../engine/vendors/unipile.js";
import { requireUser } from "../lib/context.js";
import type { AppEnv } from "../lib/factory.js";
import { isFeatureOn } from "../lib/feature-flags.js";
import type { LeadViewer } from "../services/lead-message.service.js";
import {
  type OrganizationMembershipWithAccess,
  requireOrganizationMembershipForShellOf,
  requirePaidOrganizationActionOf,
} from "./organization.middleware.js";

async function requireSendingOn(userId: string): Promise<void> {
  if (!(await isFeatureOn("send-from-huglead", userId))) {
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
  userId: string,
): Promise<OrganizationMembershipWithAccess> {
  const resolved = await requirePaidOrganizationActionOf("decideLeads", organizationId, userId);
  await requireSendingOn(userId);

  return resolved;
}

export async function requireLeadViewer(
  c: Context<AppEnv>,
  { leadId, organizationId }: Omit<LeadViewer, "userId">,
): Promise<LeadViewer> {
  const { id: userId } = requireUser(c);
  await requireSendingOf(organizationId, userId);

  return { leadId, organizationId, userId };
}

export async function requireDisconnectOf(organizationId: string, userId: string): Promise<void> {
  await requireOrganizationMembershipForShellOf(organizationId, userId);
  await requireSendingOn(userId);
}
