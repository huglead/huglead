import { launchStage, limits, routes } from "@huglead/shared/constants";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { reachLeadLimitViaApi } from "./support/leads-page";
import {
  createSubjectOrganization,
  openSubjectPage,
  signUpSubject,
  subjectTag,
} from "./support/subject";

const LIMIT = String(limits.MAX_BETA_LEADS_PER_ACCOUNT);

test.skip(launchStage !== "beta", "Only the beta has a popup");

test("is welcomed once in each tab, and reads what happens after the last lead while the app is open", async ({
  browser,
}) => {
  const tag = subjectTag();
  const founder = await signUpSubject(tag, "Beta");
  let context: BrowserContext | undefined;

  const welcome = (tab: Page) =>
    tab.getByRole("dialog", { exact: true, name: `${LIMIT} people checked for free` });
  const end = (tab: Page) =>
    tab.getByRole("dialog", { exact: true, name: "You've reached the end of the beta" });
  const row = (tab: Page, found: string) =>
    tab.getByRole("button", { exact: true, name: `Beta ${found} of ${LIMIT} people checked` });

  try {
    const organization = await createSubjectOrganization(founder, tag);
    const opened = await openSubjectPage(browser, founder, { seesBetaPopup: true });
    context = opened.context;
    const { page } = opened;

    await test.step("opens the app and closes the welcome", async () => {
      await page.goto(routes.organizationHome(organization.slug));
      await expect(welcome(page)).toBeVisible();
      await page.getByRole("button", { exact: true, name: "Start finding leads" }).click();
      await expect(welcome(page)).toHaveCount(0);
    });

    await test.step("reloads and opens another page without a second welcome", async () => {
      await page.reload();
      await expect(row(page, "0")).toBeVisible();
      await expect(welcome(page)).toHaveCount(0);

      await page.goto(routes.account);
      await expect(row(page, "0")).toBeVisible();
      await expect(welcome(page)).toHaveCount(0);
    });

    await test.step("is welcomed again in a new tab", async () => {
      const tab = await opened.context.newPage();
      await tab.goto(routes.organizationHome(organization.slug));
      await expect(welcome(tab)).toBeVisible();
      await tab.keyboard.press("Escape");
      await expect(welcome(tab)).toHaveCount(0);
      await tab.close();
    });

    await test.step("opens it from the sidebar", async () => {
      await row(page, "0").click();
      await expect(welcome(page)).toBeVisible();
      await page.getByRole("button", { exact: true, name: "Back to Huglead" }).click();
      await expect(welcome(page)).toHaveCount(0);
    });

    await test.step("comes back to the open app after the last lead was found", async () => {
      await reachLeadLimitViaApi(founder.apiRequest, organization.id);
      await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));

      await expect(end(page)).toBeVisible();
      await page.getByRole("button", { exact: true, name: "Close" }).click();
      await expect(end(page)).toHaveCount(0);
    });

    await test.step("reads it again from the note, after a reload that shows no popup", async () => {
      await page.reload();
      await expect(row(page, LIMIT)).toBeVisible();
      await expect(end(page)).toHaveCount(0);

      await page.getByRole("button", { exact: true, name: "What now?" }).click();
      await expect(end(page)).toBeVisible();
    });
  } finally {
    try {
      await context?.close();
    } finally {
      await founder.apiRequest.dispose();
    }
  }
});
