import { routes } from "@huglead/shared/constants";
import { isCampaignPage } from "./organization-pages";

export function organizationSwitchHref(
  pathname: string,
  activeSlug: string,
  nextSlug: string,
): string {
  const segments = pathname.split("/").filter((segment) => segment.length > 0);

  if (segments[0] !== activeSlug) {
    return routes.organizationHome(nextSlug);
  }

  return isCampaignPage(pathname)
    ? routes.organizationCampaigns(nextSlug)
    : routes.organizationPath(nextSlug, segments.slice(1));
}
