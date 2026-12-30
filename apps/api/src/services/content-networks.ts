import { type ContentNetwork, repositories } from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import { HTTPException } from "hono/http-exception";

export async function connectedNetworks(organizationId: string): Promise<ContentNetwork[]> {
  const accounts = await repositories.contentAccount.listConnected(organizationId);
  return accounts.map(({ network }) => network);
}

export async function requireNetworksInUse(organizationId: string): Promise<ContentNetwork[]> {
  const [settings, networks] = await Promise.all([
    repositories.contentSettings.findByOrganizationId(organizationId),
    connectedNetworks(organizationId),
  ]);

  if (settings?.isOn === false) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONTENT_OFF });
  }

  if (networks.length === 0) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONTENT_ACCOUNT_REQUIRED });
  }

  return networks;
}
