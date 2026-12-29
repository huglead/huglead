import { routes } from "@huglead/shared/constants";
import type { Locator, Page } from "@playwright/test";
import { expect } from "../fixtures";
import { sidebarLink } from "./sidebar";

const MCP_PAGE_PATH = /^\/[^/]+\/settings\/mcp$/u;

function publicConnectHeading(page: Page): Locator {
  return page.getByRole("heading", { level: 1, name: "Connect your assistant", exact: true });
}

export function sidebarMcpLink(page: Page): Locator {
  return sidebarLink(page, "MCP");
}

export async function openConnectFromSiteHeader(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "Connect", exact: true })
    .click();
}

export async function expectMcpPage(page: Page): Promise<void> {
  await expect(page, "the MCP page should open inside the app").toHaveURL((url) =>
    MCP_PAGE_PATH.test(url.pathname),
  );
  await expect(page.getByRole("heading", { level: 1, name: "MCP", exact: true })).toBeVisible();
  await expect(sidebarMcpLink(page)).toHaveAttribute("aria-current", "page");
}

export async function expectPublicConnectPage(page: Page): Promise<void> {
  await expect(page, "Connect should stay public").toHaveURL(
    (url) => url.pathname === routes.connect,
  );
  await expect(publicConnectHeading(page)).toBeVisible();
  await expect(sidebarMcpLink(page)).toHaveCount(0);
}
