import { routes } from "@huglead/shared/constants";
import type { ContentNetwork } from "@huglead/shared/dtos";
import type { ConfirmContentAccountBody } from "@huglead/shared/validators";
import * as z from "zod";

export interface ContentReturn {
  confirmation: ConfirmContentAccountBody | null;
  network: ContentNetwork | null;
  storyId: string | null;
}

const RETURN_CONNECTED = "connected";
const StoryIdSchema = z.uuid().nullable().catch(null);
const RETURN_PLATFORMS: ReadonlyMap<string | null, ContentNetwork> = new Map([
  ["INSTAGRAM", "instagram"],
  ["LINKEDIN", "linkedin"],
  ["TWITTER", "x"],
]);

export function readContentReturn(params: Pick<URLSearchParams, "get">): ContentReturn | null {
  const accountId = params.get("accountId");
  const state = params.get("state");
  const status = params.get("status");

  if (accountId === null && state === null && status === null) {
    return null;
  }

  return {
    confirmation: accountId && state && status === RETURN_CONNECTED ? { accountId, state } : null,
    network: RETURN_PLATFORMS.get(params.get("platform")) ?? null,
    storyId: StoryIdSchema.parse(params.get("story")),
  };
}

export function isContentReturn({
  pathname,
  search,
}: Pick<Location, "pathname" | "search">): boolean {
  const [, organizationSlug = ""] = pathname.split("/");

  return (
    pathname === routes.organizationFreeContent(organizationSlug) &&
    readContentReturn(new URLSearchParams(search)) !== null
  );
}

export function dropContentReturn(): void {
  if (isContentReturn(window.location)) {
    window.history.replaceState(null, "", window.location.pathname);
  }
}
