import { routes } from "@huglead/shared/constants";
import type { OrganizationDto } from "@huglead/shared/dtos";
import { siteUrl } from "./site-url";

export function setupPrompt(organization?: Pick<OrganizationDto, "name" | "slug">): string {
  const task =
    organization === undefined
      ? "Set up Huglead for me"
      : `Set up ${organization.name} (${organization.slug}) on Huglead for me`;

  return `${task}: read ${siteUrl(routes.setupGuide)} and follow it.`;
}
