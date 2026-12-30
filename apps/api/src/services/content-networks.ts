import {
  type ContentNetwork,
  type ContentPost,
  type ContentVersion,
  repositories,
} from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import { HTTPException } from "hono/http-exception";

interface PlannedPost extends Pick<ContentPost, "status"> {
  versions: readonly Pick<ContentVersion, "isIncluded" | "network">[];
}

export function networksLeft(
  { status, versions }: PlannedPost,
  connected: readonly ContentNetwork[],
): ContentNetwork[] {
  return connected.filter(
    (network) =>
      status === "draft" ||
      versions.some((version) => version.isIncluded && version.network === network),
  );
}

export async function connectedNetworks(organizationId: string): Promise<ContentNetwork[]> {
  const accounts = await repositories.contentAccount.listConnected(organizationId);
  return accounts.map(({ network }) => network);
}

export async function isContentOn(organizationId: string): Promise<boolean> {
  const settings = await repositories.contentSettings.findByOrganizationId(organizationId);
  return settings?.isOn !== false;
}

export async function requireNetworksInUse(organizationId: string): Promise<ContentNetwork[]> {
  const [isOn, networks] = await Promise.all([
    isContentOn(organizationId),
    connectedNetworks(organizationId),
  ]);

  if (!isOn) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONTENT_OFF });
  }

  if (networks.length === 0) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONTENT_ACCOUNT_REQUIRED });
  }

  return networks;
}
