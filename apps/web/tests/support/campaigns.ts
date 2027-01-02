import type { Locator, Page } from "@playwright/test";
import { expect } from "../fixtures";
import { sidebarLink } from "./sidebar";

export function campaignRow(page: Page, name: string): Locator {
  return page
    .getByRole("main")
    .getByRole("list", { exact: true, name: "Campaigns" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { exact: true, name }) });
}

export async function expectInCampaign(page: Page, name: string): Promise<void> {
  const breadcrumb = page.getByRole("navigation", { exact: true, name: "Breadcrumb" });

  await expect(breadcrumb.getByText(name, { exact: true })).toBeVisible();
  await expect(breadcrumb.getByRole("link", { exact: true, name: "Campaigns" })).toBeVisible();
}

export async function openCampaign(page: Page, name: string): Promise<void> {
  await sidebarLink(page, "Campaigns").click();
  await campaignRow(page, name).click();
  await sidebarLink(page, "Goals").click();
  await expect(page.getByRole("heading", { exact: true, level: 1, name: "Goals" })).toBeVisible();
  await expectInCampaign(page, name);
}
