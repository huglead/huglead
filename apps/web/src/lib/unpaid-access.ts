import { routes } from "@huglead/shared/constants";
import type { OrganizationDto } from "@huglead/shared/dtos";

export function opensWithoutPlan(
  pathname: string,
  { slug, viewerRole }: Pick<OrganizationDto, "slug" | "viewerRole">,
): boolean {
  return (
    pathname === routes.organizationMcp(slug) ||
    pathname === routes.organizationSending(slug) ||
    pathname === routes.organizationDomains(slug) ||
    (viewerRole === "owner" &&
      (pathname === routes.organizationHome(slug) ||
        pathname === routes.organizationSettings(slug)))
  );
}
