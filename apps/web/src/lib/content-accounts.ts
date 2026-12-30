import { errors, httpStatus } from "@huglead/shared/constants";
import type { ContentAccountDto, ContentDto, ContentNetwork } from "@huglead/shared/dtos";
import { ApiError } from "./api-response";

export type ActiveContent = Extract<ContentDto, { status: "on" }>;

export interface ContentPlace {
  account: ContentAccountDto | null;
  network: ContentNetwork;
}

export const CONTENT_NETWORK_NAMES: Readonly<Record<ContentNetwork, string>> = {
  instagram: "Instagram",
  linkedin: "LinkedIn",
  x: "X",
};

export const CONTENT_NETWORKS: readonly ContentNetwork[] = ["linkedin", "x", "instagram"];

export function contentPlaces(accounts: readonly ContentAccountDto[]): ContentPlace[] {
  return CONTENT_NETWORKS.map((network) => ({
    account: accounts.find((account) => account.network === network) ?? null,
    network,
  }));
}

export function withoutContentAccount(
  content: ContentDto | undefined,
  accountId: string,
): ContentDto | undefined {
  return content?.status === "on"
    ? { ...content, accounts: content.accounts.filter(({ id }) => id !== accountId) }
    : content;
}

export function contentStartProblem(err: Error, network: ContentNetwork): string {
  const name = CONTENT_NETWORK_NAMES[network];

  return err instanceof ApiError && err.status === httpStatus.CONFLICT
    ? `${name} is already connected.`
    : `Connecting ${name} didn't start. Try again.`;
}

export function contentReturnProblem(err: Error | null, network: ContentNetwork | null): string {
  const name = network === null ? "The account" : CONTENT_NETWORK_NAMES[network];

  if (!(err instanceof ApiError) || err.status !== httpStatus.CONFLICT) {
    return `${name} wasn't connected. Try again.`;
  }

  return err.message === errors.CONNECT_AGAIN
    ? `${name} needs one more try. Connect it again.`
    : `${name} wasn't connected. If another organization in Huglead uses this account, disconnect it there first.`;
}
