import {
  type OrganizationMembershipWithAccess,
  requirePaidOrganizationActionOf,
} from "./organization.middleware.js";

export async function requireContentOf(
  organizationId: string,
  userId: string,
): Promise<OrganizationMembershipWithAccess> {
  return requirePaidOrganizationActionOf("publishContent", organizationId, userId);
}
