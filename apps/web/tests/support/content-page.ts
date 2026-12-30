import type { OrganizationDto } from "@huglead/shared/dtos";
import { createElement, type ComponentType } from "react";
import { Toaster } from "sonner";
import { vi } from "vitest";
import { AppFrameContext, type AppFrame } from "../../src/components/shell/AppFrameContext";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { mount } from "./dom";
import { createProductApi, ORGANIZATION_ID, type Answer } from "./product-api";
import { productFixture } from "./product-fixture";

const FRAME: AppFrame = {
  attachTrigger: vi.fn(),
  collapsed: false,
  expanded: true,
  toggle: vi.fn(),
  toggleShortcut: undefined,
};

export const CONTENT_ORGANIZATION: OrganizationDto = {
  accessState: "normal",
  createdAt: "2026-01-01T00:00:00.000Z",
  id: ORGANIZATION_ID,
  logoUrl: null,
  name: "Acme",
  onboardingRequired: false,
  slug: "acme",
  viewerRole: "member",
};

export function mountContentPage(
  page: ComponentType,
  answers: Readonly<Record<string, Answer>>,
): ReturnType<typeof createProductApi> {
  const api = createProductApi(productFixture(), answers);
  mount(
    createElement(
      api.Provider,
      null,
      createElement(
        AppFrameContext,
        { value: FRAME },
        createElement(ActiveOrganizationProvider, {
          children: [
            createElement(page, { key: "page" }),
            createElement(Toaster, { key: "toasts" }),
          ],
          organization: CONTENT_ORGANIZATION,
        }),
      ),
    ),
  );

  return api;
}

export function openDialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>(':not([data-overlay-exiting]) > [role="dialog"]');
}

export function shownToasts(): (string | null)[] {
  return [...document.querySelectorAll("[data-sonner-toast] [data-title]")].map(
    ({ textContent }) => textContent,
  );
}
