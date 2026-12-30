import { errors, httpStatus } from "@huglead/shared/constants";
import { HTTPException } from "hono/http-exception";
import { isFeatureOn } from "../lib/feature-flags.js";
import { requirePaidOrganizationActionOf } from "./organization.middleware.js";

export async function requireContentOf(organizationId: string, userId: string): Promise<void> {
  await requirePaidOrganizationActionOf("publishContent", organizationId, userId);

  if (!(await isFeatureOn("free-content", userId))) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }
}
