import { type LeadWithContext, repositories } from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import { HTTPException } from "hono/http-exception";

export interface LeadViewer {
  leadId: string;
  organizationId: string;
  userId: string;
}

export async function requestedLead(
  organizationId: string,
  leadId: string,
): Promise<LeadWithContext> {
  const lead = await repositories.lead.findByIdAndOrganizationId(leadId, organizationId);

  if (lead === null) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  return lead;
}
