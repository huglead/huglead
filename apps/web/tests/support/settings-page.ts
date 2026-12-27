import type { OrganizationDto, ProductDto } from "@huglead/shared/dtos";
import { createElement, type ComponentType } from "react";
import { AppFrameContext, type AppFrame } from "../../src/components/shell/AppFrameContext";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { mount, wait } from "./dom";
import { createProductApi, ORGANIZATION_ID, storeChanges } from "./product-api";

type Answers = Parameters<typeof createProductApi>[1];

interface SettingsPageOptions {
  answers?: Answers;
  organization?: Partial<OrganizationDto>;
  saveMs?: number;
}

const ORGANIZATION: OrganizationDto = {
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

// A whole settings page of an organization, on an api that stores what it is sent. With fake timers.
export async function openSettingsPage(
  page: ComponentType,
  product: ProductDto,
  { answers = {}, organization = {}, saveMs }: SettingsPageOptions = {},
) {
  const api = createProductApi(product, { "PATCH product": storeChanges, ...answers }, saveMs);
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
