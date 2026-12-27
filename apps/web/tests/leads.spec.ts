import { httpStatus, routes } from "@huglead/shared/constants";
import { OrganizationResponseSchema } from "@huglead/shared/dtos";
import { expect, test } from "./fixtures";
import { expectLeadsPage, seedLeadsViaApi } from "./support/leads-page";
import { expectHydrated } from "./support/react-hydration";
import { uniqueSlug } from "./support/unique";

const SCREEN = { height: 720, width: 1280 };
const SHORT_SCREEN = { ...SCREEN, height: 480 };
const READY_LEAD = "Robin Vale";
const REPLIED_LEAD = "Sam Hollis";
const READY_SIGNAL = "How do you all stop missing invoices?";
const READY_EMAIL = "robin@vale.example";
const READY_PROFILE = "linkedin.com/in/robin-vale";
const READY_MESSAGE = "Hi Robin, saw you asked how to stop missing invoices. Worth a look?";
const REDDIT_COMPOSE = "https://www.reddit.com/message/compose/";

test("finds a lead by source and search, steps through the list, changes its status, rejects it, takes it back, copies its message, adds who it is, opens the message on Reddit and marks it as sent", async ({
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
      await next.getByRole("button", { exact: true, name: "Previous lead" }).click();

      const signal = panel.getByRole("button", { name: `Asked · ${READY_SIGNAL}` });
      const post = panel.getByRole("link", { exact: true, name: "Open on Reddit" });
      await expect(post).toBeHidden();
      await signal.click();
      await expect(panel.getByText(READY_SIGNAL, { exact: true })).toBeVisible();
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
      await panel.getByRole("button", { exact: true, name: "Copy" }).click();

      await expect(panel.getByRole("button", { name: "Copied" })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(READY_MESSAGE);
    });

    await test.step("adds the profile and the email of somebody Reddit doesn't show", async () => {
      await panel.getByRole("button", { name: "Add what you know" }).click();
      await panel.getByRole("textbox", { name: "LinkedIn or X profile" }).fill(READY_PROFILE);
      await panel.getByRole("button", { name: "Only save" }).click();
      const profile = panel.getByRole("link", { name: "LinkedIn" });
      await expect(profile).toHaveAttribute("href", `https://${READY_PROFILE}`);

      await panel.getByRole("button", { name: "Add email" }).click();
      const email = panel.getByRole("textbox", { name: "Email" });
      await email.fill(READY_EMAIL);
      await email.press("Enter");
      await expect(panel.getByRole("link", { name: READY_EMAIL })).toBeVisible();
      await page.reload();

      await expect(panel.getByRole("link", { name: READY_EMAIL })).toBeVisible();
      await expect(profile).toBeVisible();
    });

    await test.step("opens Reddit with the message copied and filled in, and says that it was sent", async () => {
      await context.route(`${REDDIT_COMPOSE}**`, (route) => route.fulfill({ body: "Reddit" }));
      await page.evaluate(() => navigator.clipboard.writeText(""));
      const popup = page.waitForEvent("popup");
      await panel.getByRole("link", { name: "Copy and open Reddit" }).click();
      const reddit = await popup;
      await reddit.waitForURL(`${REDDIT_COMPOSE}**`);
      expect(new URL(reddit.url()).searchParams.get("message")).toBe(READY_MESSAGE);
      await reddit.close();
      await page.bringToFront();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(READY_MESSAGE);

      await expect(panel.getByText("Did you send it?", { exact: true })).toBeVisible();
      await panel.getByRole("button", { name: "Yes, mark as sent" }).click();
      await expect(panel.getByText("Contacted", { exact: true })).toBeVisible();
      await expect(panel.getByText("Sent", { exact: true })).toBeVisible();
    });

    await test.step("takes it back, and marks it as sent without opening Reddit", async () => {
      await panel.getByRole("button", { name: "Undo" }).click();
      await panel.getByRole("button", { exact: true, name: "Mark as sent" }).click();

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
