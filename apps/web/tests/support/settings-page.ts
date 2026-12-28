import type { CampaignDto, OrganizationDto, ProductDto } from "@huglead/shared/dtos";
import { createElement, type ComponentType } from "react";
import { AppFrameContext, type AppFrame } from "../../src/components/shell/AppFrameContext";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { mount, wait } from "./dom";
import { createProductApi, ORGANIZATION_ID, storeChanges } from "./product-api";

type Answers = Parameters<typeof createProductApi>[1];

interface SettingsPageOptions {
  answers?: Answers;
  campaigns?: readonly CampaignDto[];
  organization?: Partial<OrganizationDto>;
  saveMs?: number;
}

export const ORGANIZATION: OrganizationDto = {
  accessState: "normal",
  createdAt: "2026-01-01T00:00:00.000Z",
  id: ORGANIZATION_ID,
  logoUrl: null,
  name: "Acme",
  onboardingRequired: false,
  slug: "acme",
  viewerRole: "owner",
};

const FRAME: AppFrame = {
  attachTrigger: () => undefined,
  collapsed: false,
  expanded: true,
  toggle: () => undefined,
  toggleShortcut: undefined,
};

export async function openSettingsPage(
  page: ComponentType,
  product: ProductDto,
  { answers = {}, campaigns, organization = {}, saveMs }: SettingsPageOptions = {},
) {
  const api = createProductApi(
    product,
    { "PATCH campaign": storeChanges, "PATCH product": storeChanges, ...answers },
    saveMs,
    campaigns,
  );
  const provided = createElement(ActiveOrganizationProvider, {
    children: createElement(page),
    organization: { ...ORGANIZATION, ...organization },
  });
  mount(
    createElement(api.Provider, null, createElement(AppFrameContext, { value: FRAME }, provided)),
  );
  await wait(1);

  return api;
}
