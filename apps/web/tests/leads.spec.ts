import { httpStatus, launchStage, limits, routes } from "@huglead/shared/constants";
import { OrganizationResponseSchema } from "@huglead/shared/dtos";
import type { BrowserContext, Locator } from "@playwright/test";
import { expect, test } from "./fixtures";
import { expectLeadsPage, reachLeadLimitViaApi, seedLeadsViaApi } from "./support/leads-page";
import { expectHydrated } from "./support/react-hydration";
import {
  createSubjectOrganization,
  openSubjectPage,
  signUpSubject,
  subjectTag,
} from "./support/subject";
import { uniqueSlug } from "./support/unique";

const SCREEN = { height: 720, width: 1280 };
const SHORT_SCREEN = { ...SCREEN, height: 360 };
const PHONE = { height: 844, width: 390 };
const FOCUS_RING_PX = 2;
const READY_LEAD = "Robin Vale";
const REPLIED_LEAD = "Sam Hollis";
const READY_SIGNAL = "How do you all stop missing invoices?";
const READY_EMAIL = "robin@vale.example";
const READY_PROFILE = "linkedin.com/in/robin-vale";
const READY_LOCATION = "Lisbon, Portugal";
const READY_MESSAGE = "Hi Robin, saw you asked how to stop missing invoices. Worth a look?";

function roomAround(control: Locator): Promise<number> {
  return control.evaluate((element) => {
    const area = element.parentElement?.getBoundingClientRect() ?? new DOMRect();
    const { bottom, left, right, top } = element.getBoundingClientRect();

    return Math.min(left - area.left, top - area.top, area.right - right, area.bottom - bottom);
  });
}

test("finds a lead by source and search, steps through the list, changes its status, rejects it, takes it back, copies its message, adds who it is and marks it as sent", async ({
  apiRequest,
  context,
  page,
}) => {
  const slug = uniqueSlug("leads");
  const created = await apiRequest.post("/api/organizations", {
    data: { name: "Leads Organization", slug },
  });
  expect(created.status(), "the organization should be created").toBe(httpStatus.CREATED);
  const { id } = OrganizationResponseSchema.parse(await created.json()).data;

  const readyLead = page.getByRole("link", { exact: true, name: READY_LEAD });
  const repliedLead = page.getByRole("link", { exact: true, name: REPLIED_LEAD });
  const panel = page.getByRole("dialog", { exact: true, name: READY_LEAD });
  const details = page.getByRole("dialog", { exact: true, name: "Edit details" });
  const emailMenu = panel.getByRole("button", { exact: true, name: "Email" });

  try {
    await seedLeadsViaApi(apiRequest, id);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await test.step("opens Leads and shows only the ones found on LinkedIn, also after a reload", async () => {
      await page.goto(routes.organizationHome(slug));
      await expectLeadsPage(page);
      await expect(readyLead).toBeVisible();

      const filters = page.getByRole("button", { name: "Filters" });
      await expectHydrated(filters, "the Filters button");
      await filters.click();
      await page.getByRole("combobox", { name: "Source" }).click();
      await page.getByRole("option", { name: "LinkedIn" }).click();
      await expect(readyLead).toHaveCount(0);
      await page.reload();

      await expect(repliedLead).toBeVisible();
      await expect(readyLead).toHaveCount(0);
    });

    await test.step("searches among them without a match, and clears both", async () => {
      const search = page.getByRole("searchbox", { name: "Search leads" });
      await expectHydrated(search, "the search");
      await search.fill("robin");
      await expect(page.getByRole("heading", { name: "No leads match" })).toBeVisible();
      await page.getByRole("button", { name: "Clear search and filters" }).click();

      await expect(search).toHaveValue("");
      await expect(readyLead).toBeVisible();
      await expect(repliedLead).toBeVisible();
    });

    await test.step("steps from the first lead to the next one and back, and reads a signal", async () => {
      await page.setViewportSize(SHORT_SCREEN);
      await readyLead.click();
      const nextLead = panel.getByRole("button", { exact: true, name: "Next lead" });
      await expect(panel.getByRole("button", { name: "Reject" })).toBeVisible();
      await panel.hover();
      await page.mouse.wheel(0, SHORT_SCREEN.height);
      await expect(panel.getByText("Why this lead", { exact: true })).not.toBeInViewport();
      await expect(nextLead).toBeInViewport();
      await nextLead.click();
      const next = page.getByRole("dialog", { exact: true, name: REPLIED_LEAD });
      await expect(next.getByRole("heading", { exact: true, name: REPLIED_LEAD })).toBeInViewport();
      await next.getByRole("button", { exact: true, name: "Previous lead" }).click();

      const signal = panel.getByRole("button", { name: "Asked on Reddit" });
      const post = panel.getByRole("link", { exact: true, name: "Open on Reddit" });
      await expect(panel.getByText(READY_SIGNAL, { exact: true })).toBeVisible();
      await expect(post).toHaveAttribute("target", "_blank");
      await signal.click();
      await expect(post).toBeHidden();
      await signal.click();
      await expect(post).toBeVisible();

      await page.goBack();
      await expect(panel).toHaveCount(0);
      await expect(repliedLead).toBeVisible();
      await page.setViewportSize(SCREEN);
    });

    await test.step("keeps only the ready ones", async () => {
      await page.getByRole("tab", { name: "Ready" }).click();

      await expect(repliedLead).toHaveCount(0);
      await expect(readyLead).toBeVisible();
    });

    await test.step("changes the status in the row, which stays in its place, and back", async () => {
      const row = page.getByRole("row").filter({ has: readyLead });
      await row.getByRole("button", { name: "Status: Ready" }).click();
      await page.getByRole("menuitemradio", { name: "Meeting" }).click();
      await expect(page.getByRole("tab", { name: "Meeting" })).toBeVisible();
      await expect(panel).toHaveCount(0);

      await row.getByRole("button", { name: "Status: Meeting" }).click();
      await page.getByRole("menuitemradio", { name: "Ready" }).click();
      await expect(page.getByRole("tab", { name: "Meeting" })).toHaveCount(0);
      await expect(row.getByRole("button", { name: "Status: Ready" })).toBeVisible();
    });

    await test.step("rejects the lead in one click and says why", async () => {
      const row = page.getByRole("row").filter({ has: readyLead });
      const reason = row.getByRole("button", { name: "Not the right role" });
      await row.getByRole("button", { name: "Reject" }).click();
      await reason.click();

      await expect(reason).toHaveAttribute("aria-pressed", "true");
      await expect(row.getByText("Rejected", { exact: true })).toBeVisible();
    });

    await test.step("finds it under Rejected and takes it back", async () => {
      await page.getByRole("tab", { name: "Rejected" }).click();
      const row = page.getByRole("row").filter({ has: readyLead });
      await expect(row.getByRole("button", { name: "Not the right role" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await row.getByRole("button", { name: "Undo" }).click();
      await expect(readyLead).toHaveCount(0);

      await page.getByRole("tab", { name: "Ready" }).click();
      await expect(readyLead).toBeVisible();
    });

    await test.step("opens the lead and copies the message", async () => {
      await readyLead.click();
      await expect(panel).toBeVisible();
      await expect(panel.getByText(READY_MESSAGE, { exact: true })).toBeVisible();
      await expect(panel.getByRole("link", { name: "Open profile" })).toBeVisible();
      await panel.getByRole("button", { exact: true, name: "Copy" }).click();

      await expect(panel.getByRole("button", { name: "Copied" })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(READY_MESSAGE);
    });

    await test.step("adds the profile and the email of somebody Reddit doesn't show", async () => {
      await panel
        .getByRole("button", { name: "Reddit doesn't show who this is. Add details." })
        .click();
      await expect(details.getByRole("textbox", { name: "LinkedIn profile" })).toBeFocused();
      await details.getByRole("textbox", { name: "LinkedIn profile" }).fill(READY_PROFILE);
      await details.getByRole("textbox", { name: "Location" }).fill(READY_LOCATION);
      await details.getByRole("button", { exact: true, name: "Save" }).click();
      await expect(details).toHaveCount(0);
      const profile = panel.getByRole("link", { name: `${READY_LEAD} on LinkedIn` });
      await expect(profile).toHaveAttribute("href", `https://${READY_PROFILE}`);

      await panel.getByRole("button", { name: "Add details." }).click();
      const email = details.getByRole("textbox", { name: "Email" });
      await expect(email).toBeFocused();
      await email.fill(READY_EMAIL);
      await email.press("Enter");
      await expect(emailMenu).toBeVisible();
      await page.reload();

      await expect(emailMenu).toBeVisible();
      await expect(panel.getByText(READY_LOCATION, { exact: true })).toBeVisible();
      await expect(profile).toBeVisible();
    });

    await test.step("copies the email address from its menu, which can also write to it", async () => {
      await emailMenu.click();
      await expect(page.getByRole("menuitem", { name: "Send an email" })).toHaveAttribute(
        "href",
        `mailto:${READY_EMAIL}`,
      );
      await page.getByRole("menuitem", { name: "Copy email address" }).click();

      await expect(page.getByText("Copied", { exact: true })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(READY_EMAIL);
      await expect(emailMenu).toBeFocused();
    });

    await test.step("closes only the dialog with Escape, and puts back Huglead's own location", async () => {
      const edit = panel.getByRole("button", { name: "Edit details" });
      await edit.click();
      await expect(details.getByRole("textbox", { name: "Full name" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(details).toHaveCount(0);
      await expect(edit).toBeFocused();

      await edit.click();
      await details.getByRole("textbox", { name: "Location" }).fill("");
      await details.getByRole("button", { exact: true, name: "Save" }).click();
      await expect(panel.getByText(READY_LOCATION, { exact: true })).toHaveCount(0);
    });

    await test.step("marks it as sent", async () => {
      const markAsSent = panel.getByRole("button", { exact: true, name: "Mark as sent" });
      await markAsSent.click();
      await panel.getByRole("button", { name: "Undo" }).click();
      await markAsSent.click();

      await expect(panel.getByText("Contacted", { exact: true })).toBeVisible();
      await expect(panel.getByText("Sent", { exact: true })).toBeVisible();
    });

    await test.step("goes back to a list without it", async () => {
      await page.goBack();

      await expect(panel).toHaveCount(0);
      await expect(page.getByRole("tab", { name: "Contacted" })).toBeVisible();
      await expect(readyLead).toHaveCount(0);
    });
  } finally {
    await apiRequest.delete(`/api/organizations/${id}`);
  }
});

test("keeps the focus ring of Sort inside the area around it, on a desktop and a phone", async ({
  apiRequest,
  page,
}) => {
  const slug = uniqueSlug("leads-sort");
  const created = await apiRequest.post("/api/organizations", {
    data: { name: "Sorted Organization", slug },
  });
  expect(created.status(), "the organization should be created").toBe(httpStatus.CREATED);
  const { id } = OrganizationResponseSchema.parse(await created.json()).data;

  try {
    await seedLeadsViaApi(apiRequest, id);
    await page.goto(routes.organizationHome(slug));
    const sort = page.getByRole("combobox", { exact: true, name: "Sort" });
    await expect(sort).toBeVisible();

    for (const screen of [SCREEN, PHONE]) {
      await test.step(`at ${String(screen.width)} px`, async () => {
        await page.setViewportSize(screen);
        expect(
          await roomAround(sort),
          "every side of Sort should have room for its ring",
        ).toBeGreaterThanOrEqual(FOCUS_RING_PX);
      });
    }
  } finally {
    await apiRequest.delete(`/api/organizations/${id}`);
  }
});

test("says on every page that the beta's limit is reached, and keeps the leads", async ({
  browser,
}) => {
  test.skip(launchStage !== "beta", "Only the beta has a lead limit");
  const tag = subjectTag();
  const founder = await signUpSubject(tag, "Limit");
  let context: BrowserContext | undefined;

  try {
    const withLeads = await createSubjectOrganization(founder, tag, { label: "Leads" });
    const withoutLeads = await createSubjectOrganization(founder, tag, { label: "Empty" });
    await seedLeadsViaApi(founder.apiRequest, withLeads.id);
    const opened = await openSubjectPage(browser, founder);
    context = opened.context;
    const { page } = opened;
    const note = page.getByText(
      `This account has reached its limit of ${String(limits.MAX_BETA_LEADS_PER_ACCOUNT)} people checked, so Huglead has stopped looking for new ones.`,
      { exact: true },
    );
    const lead = page.getByRole("link", { exact: true, name: READY_LEAD });

    await test.step("shows the leads without a note below the limit", async () => {
      await page.goto(routes.organizationHome(withLeads.slug));
      await expect(lead).toBeVisible();
      await expect(note).toHaveCount(0);
    });

    await test.step("shows the note beside the leads at the limit", async () => {
      await reachLeadLimitViaApi(founder.apiRequest, withLeads.id);
      await page.reload();

      await expect(note).toBeVisible();
      await expect(page.getByRole("button", { name: "What now?" })).toBeVisible();
      await expect(lead).toBeVisible();
    });

    await test.step("shows it in the settings too", async () => {
      await page.goto(routes.organizationSettings(withLeads.slug));

      await expect(note).toBeVisible();
    });

    await test.step("says that the search has stopped in the account's empty organization", async () => {
      await page.goto(routes.organizationHome(withoutLeads.slug));

      await expect(note).toBeVisible();
      await expect(page.getByRole("heading", { name: "No new leads" })).toBeVisible();
    });
  } finally {
    try {
      await context?.close();
    } finally {
      await founder.apiRequest.dispose();
    }
  }
});
