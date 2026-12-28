import { httpStatus, routes } from "@huglead/shared/constants";
import { LeadListResponseSchema, OrganizationResponseSchema } from "@huglead/shared/dtos";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { seedLeadsViaApi } from "./support/leads-page";
import { expectHydrated } from "./support/react-hydration";
import { openTab, tabPanel } from "./support/tabs";
import { uniqueSlug } from "./support/unique";

const PHONE = { height: 844, width: 390 };
const READY_LEAD = "Robin Vale";
const LONG_NAME = "Maximiliana Bartholomea von Hohenstaufen-Wittelsbach-Gutmann";
const WRITTEN_BY_HUGLEAD = "Hi Robin, saw you asked how to stop missing invoices. Worth a look?";
const TEMPLATE = "Seeded product does this. How do you handle it today?";

const PRESS_MS = 90;

async function openMessageSettings(page: Page, slug: string): Promise<void> {
  await page.goto(routes.organizationMessages(slug));
  await expectHydrated(
    page.getByRole("radio", { name: "AI-powered icebreaker" }),
    "the message choice",
  );
}

async function openLead(page: Page, slug: string): Promise<void> {
  await page.goto(routes.organizationHome(slug));
  const lead = page.getByRole("link", { exact: true, name: READY_LEAD });
  await expectHydrated(lead, "the lead");
  await lead.click();
}

async function renameFirstLeadViaApi(
  ownerRequest: APIRequestContext,
  organizationId: string,
  name: string,
): Promise<void> {
  const leadsPath = `/api/organizations/${organizationId}/leads`;
  const listed = await ownerRequest.get(leadsPath);
  const [lead] = LeadListResponseSchema.parse(await listed.json()).data.leads;
  const renamed = await ownerRequest.patch(`${leadsPath}/${lead?.id}/contact`, { data: { name } });

  expect(renamed.ok(), `renaming the lead failed: ${await renamed.text()}`).toBe(true);
}

function layoutWidth(locator: Locator): Promise<number> {
  return locator.evaluate((element) => (element instanceof HTMLElement ? element.offsetWidth : 0));
}

test("the owner writes a template, sees what a lead gets, and finds exactly that on the lead", async ({
  apiRequest,
  page,
}) => {
  const slug = uniqueSlug("messages");
  const created = await apiRequest.post("/api/organizations", {
    data: { name: "Messages Organization", slug },
  });
  expect(created.status(), "the organization should be created").toBe(httpStatus.CREATED);
  const { id } = OrganizationResponseSchema.parse(await created.json()).data;

  const template = page.getByRole("textbox", { name: "Your template" });
  const saved = page.getByText("Saved", { exact: true });
  const main = page.getByRole("main");
  const panel = page.getByRole("dialog", { exact: true, name: READY_LEAD });
  const reply = `${TEMPLATE}\n\nDisclosure: Seeded product is my product.`;

  try {
    await seedLeadsViaApi(apiRequest, id);

    await test.step("inserts a variable that Huglead doesn't know for the lead", async () => {
      await openMessageSettings(page, slug);
      await page.getByRole("radio", { name: "My own template" }).click();
      await template.fill("How is ");
      await page.getByRole("button", { name: "Insert variable" }).click();
      await page.getByRole("button", { name: "Company" }).click();

      await expect(template).toHaveValue("How is {company}");
      await expect(template).toBeFocused();
      await expect(main.getByText("0 of 1 unsent lead", { exact: false })).toBeVisible();
      await expect(main.getByText("lead's company", { exact: false })).toBeVisible();
    });

    await test.step("writes one that every lead can get, which is saved on leaving it", async () => {
      await template.fill(TEMPLATE);
      await expect(main.getByText("1 of 1 unsent lead", { exact: false })).toBeVisible();
      await expect(saved, "nothing should be saved while typing").toHaveCount(0);
      await template.blur();
      await expect(saved).toBeVisible();
      await expect(
        tabPanel(page, "Direct message").getByText(TEMPLATE, { exact: true }),
      ).toBeVisible();
      await openTab(page, "Public reply");
      await expect(tabPanel(page, "Public reply").getByText(reply, { exact: true })).toBeVisible();
    });

    await test.step("finds the previewed messages on the lead", async () => {
      await openLead(page, slug);
      await expect(panel.getByText(TEMPLATE, { exact: true })).toBeVisible();
      await openTab(page, "Public reply");
      await expect(panel.getByText(reply, { exact: true })).toBeVisible();
    });

    await test.step("goes back to Huglead's messages, which are still there", async () => {
      await openMessageSettings(page, slug);
      await expect(template).toHaveValue(TEMPLATE);
      await template.click();
      await template.press("End");
      await template.pressSequentially(" Half a sent");
      await page.getByRole("radio", { name: "AI-powered icebreaker" }).click({ delay: PRESS_MS });
      await expect(saved).toBeVisible();

      await openLead(page, slug);
      await expect(panel.getByText(WRITTEN_BY_HUGLEAD, { exact: true })).toBeVisible();
    });

    await test.step("finds the template as it was, without the half that wasn't finished", async () => {
      await openMessageSettings(page, slug);
      await page.getByRole("radio", { name: "My own template" }).click();
      await expect(template).toHaveValue(TEMPLATE);
    });

    await test.step("opens the lead list on a phone, where a long name stays inside the field's width", async () => {
      await renameFirstLeadViaApi(apiRequest, id, LONG_NAME);
      await page.setViewportSize(PHONE);
      await openMessageSettings(page, slug);
      await page.getByRole("radio", { name: "My own template" }).click();
      const field = page.getByRole("combobox", { name: "What this lead gets" });
      await field.click();
      await expect(page.getByRole("option", { name: LONG_NAME })).toBeVisible();

      const list = page.getByRole("listbox");
      expect(await layoutWidth(list)).toBe(await layoutWidth(field));
    });
  } finally {
    await apiRequest.delete(`/api/organizations/${id}`);
  }
});
