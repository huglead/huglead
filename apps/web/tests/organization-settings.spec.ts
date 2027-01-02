import {
  defaultTrackedEvents,
  httpStatus,
  launchStage,
  routes,
  time,
} from "@huglead/shared/constants";
import {
  OrganizationListResponseSchema,
  type OrganizationDto,
  type OrganizationResponse,
} from "@huglead/shared/dtos";
import type { APIRequestContext, BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test, webOrigin } from "./fixtures";
import { PNG_1X1, stubCdnLogos, stubR2Storage } from "./support/attachments";
import { expectAutosaved } from "./support/autosave";
import { closeBetaPopups } from "./support/beta-popup";
import { campaignRow, expectInCampaign, openCampaign } from "./support/campaigns";
import {
  addColleague,
  removeColleague,
  signUpThrowawayAccount,
  type Colleague,
} from "./support/colleague";
import { seedConsentCookie } from "./support/consent";
import { CORS_HEADERS } from "./support/cors";
import { expectLeadsPage } from "./support/leads-page";
import { expectNotFoundPage } from "./support/not-found";
import { startWithoutWebsite } from "./support/onboarding";
import {
  campaignsOf,
  productOf,
  seedCampaignViaApi,
  seedProductViaApi,
} from "./support/organization-product";
import { isOrganizationSeenRequest, recordRequests } from "./support/page-data";
import { expectHydrated } from "./support/react-hydration";
import { chooseRowMenuItem, expectRowMenuItems } from "./support/row-menu";
import {
  organizationSettingsHeading,
  organizationSwitcherButton,
  organizationSwitcherRow,
  sidebarGroupLinks,
  sidebarLink,
  sidebarLinks,
} from "./support/sidebar";
import {
  createSubjectOrganization,
  disposeSubjects,
  openSubjectPage,
  signUpSubject,
  subjectTag,
} from "./support/subject";
import { uniqueSlug } from "./support/unique";

const MAIN_CAMPAIGN = "Main campaign";
const LAST_PAGE =
  launchStage === "beta"
    ? { href: routes.organizationDomains, label: "Domains" }
    : { href: routes.organizationBilling, label: "Billing" };

async function createOrganization(
  apiRequest: APIRequestContext,
  name: string,
  slug: string,
): Promise<string> {
  const res = await apiRequest.post("/api/organizations", { data: { name, slug } });
  expect(res.status(), "the organization should be created").toBe(httpStatus.CREATED);
  const body = (await res.json()) as OrganizationResponse;
  return body.data.id;
}

async function listOrganizations(apiRequest: APIRequestContext): Promise<OrganizationDto[]> {
  const list = await apiRequest.get("/api/organizations");
  expect(list.ok(), "the organization list should be readable").toBeTruthy();
  return OrganizationListResponseSchema.parse(await list.json()).data;
}

async function organizationViaApi(
  apiRequest: APIRequestContext,
  organizationId: string,
): Promise<OrganizationDto | undefined> {
  return (await listOrganizations(apiRequest)).find(
    (organization) => organization.id === organizationId,
  );
}

async function deleteOrganizationIfPresent(
  apiRequest: APIRequestContext,
  organizationId: string,
): Promise<void> {
  if ((await organizationViaApi(apiRequest, organizationId)) !== undefined) {
    await apiRequest.delete(`/api/organizations/${organizationId}`);
  }
}

function deleteOrganizationButton(page: Page): Locator {
  return page.getByRole("button", { name: "Delete organization", exact: true });
}

function deleteDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Delete organization", exact: true });
}

function organizationSaveButton(page: Page): Locator {
  return page.getByRole("main").getByRole("button", { name: "Save", exact: true });
}

function nameSlugForm(page: Page): Locator {
  return page.locator("form").filter({ has: page.getByLabel("Slug", { exact: true }) });
}

function websiteInput(page: Page): Locator {
  return page.getByRole("main").getByLabel("Website", { exact: true });
}

function slugWarning(page: Page): Locator {
  return page.getByRole("main").getByRole("alert").filter({ hasText: "new address" });
}

function leaveDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Leave without saving?", exact: true });
}

async function confirmDelete(page: Page, organizationName: string): Promise<void> {
  const dialog = deleteDialog(page);
  const confirm = dialog.getByRole("button", { name: "Delete organization", exact: true });
  const confirmInput = dialog.getByLabel("Type the organization name to confirm");

  await deleteOrganizationButton(page).click();
  await expect(confirmInput).toHaveValue("");
  await expect(confirm, "delete should wait for the typed name").toBeDisabled();
  await confirmInput.fill(organizationName);
  await confirm.click();
  await expect(page.getByText("Organization deleted", { exact: true })).toBeVisible();
}

async function typeInto(input: Locator, value: string): Promise<void> {
  await input.click();
  await input.press("ControlOrMeta+a");
  await input.press("Delete");
  await input.pressSequentially(value, { delay: 50 });
  await expect(input).toHaveValue(value);
}

test.describe("Organization settings page (authenticated)", () => {
  test("one sidebar lists every page, keeps the open one in view, and follows to another organization", async ({
    apiRequest,
    page,
  }) => {
    const slug = uniqueSlug("ts-sidebar");
    const otherSlug = uniqueSlug("ts-sidebar-other");
    const organizationId = await createOrganization(apiRequest, "Sidebar Organization", slug);
    const otherId = await createOrganization(apiRequest, "Second Organization", otherSlug);
    const pageHeading = (name: string) =>
      page.getByRole("heading", { exact: true, level: 1, name });

    try {
      await seedProductViaApi(apiRequest, organizationId, "finished");
      await seedProductViaApi(apiRequest, otherId, "finished");

      await test.step("the owner finds every page in three groups", async () => {
        await page.goto(routes.organizationMcp(slug));
        await expect(sidebarGroupLinks(page, "Home")).toHaveText([
          "Campaigns",
          "Leads",
          "News",
          "Social posts",
        ]);
        await expect(sidebarGroupLinks(page, "Prospecting")).toHaveText([
          "Company profile",
          "Social accounts",
          "Competitors",
        ]);
        await expect(sidebarGroupLinks(page, "Organization")).toHaveText([
          "Settings",
          "Members",
          "MCP",
          "Sending accounts",
          "Domains",
          ...(launchStage === "beta" ? [] : ["Billing"]),
        ]);
      });

      await test.step("the owner opens the campaign, and in it Signals and Keywords, each with only its own content", async () => {
        const main = page.getByRole("main");
        const buyingMoment = main.getByRole("switch", { exact: true, name: "New job" });
        const addKeyword = main.getByLabel("Add keyword", { exact: true });

        await openCampaign(page, MAIN_CAMPAIGN);
        await expect(sidebarGroupLinks(page, MAIN_CAMPAIGN)).toHaveText([
          "Sequence",
          "Goals",
          "Messages",
          "Targeting",
          "Signals",
          "Keywords",
        ]);

        await sidebarLink(page, "Signals").click();
        await expect(pageHeading("Signals")).toBeVisible();
        await expect(buyingMoment).toBeVisible();
        await expect(addKeyword).toHaveCount(0);

        await sidebarLink(page, "Keywords").click();
        await expect(pageHeading("Keywords")).toBeVisible();
        await expect(sidebarLink(page, "Keywords")).toHaveAttribute("aria-current", "page");
        await expect(addKeyword).toBeVisible();
        await expect(buyingMoment).toHaveCount(0);
      });

      await test.step("the owner switches the organization, and lands on its campaigns", async () => {
        await organizationSwitcherButton(page, "Sidebar Organization").click();
        await organizationSwitcherRow(page, "Second Organization").click();
        await expect(page).toHaveURL(
          (url) => url.pathname === routes.organizationCampaigns(otherSlug),
        );
        await expect(organizationSwitcherButton(page, "Second Organization")).toBeVisible();
      });

      await test.step("the owner opens the last page in a low window, and sees its link", async () => {
        const link = sidebarLink(page, LAST_PAGE.label);
        await page.setViewportSize({ height: 640, width: 1280 });
        await page.goto(LAST_PAGE.href(slug));
        await expect(link).toHaveAttribute("aria-current", "page");
        await expect(link).toBeInViewport({ ratio: 1 });
      });

      await test.step("the owner opens a section that doesn't exist", async () => {
        await page.goto(routes.organizationPath(slug, ["settings", "unknown"]));
        await expectNotFoundPage(page);
      });
    } finally {
      await deleteOrganizationIfPresent(apiRequest, organizationId);
      await deleteOrganizationIfPresent(apiRequest, otherId);
    }
  });

  test(
    "one Save under name and slug stays disabled until either changes, and a new name alone saves and survives a reload",
    { tag: "@browsers" },
    async ({ apiRequest, page }) => {
      const slug = uniqueSlug("ts-rename");
      const organizationId = await createOrganization(apiRequest, "Rename Organization", slug);
      const nameInput = page.getByLabel("Organization name");
      const save = organizationSaveButton(page);

      try {
        await test.step("the owner opens settings with the name and slug prefilled", async () => {
          await page.goto(routes.organizationSettings(slug));
          await expect(nameInput).toHaveValue("Rename Organization");
          await expect(page.getByLabel("Slug")).toHaveValue(slug);
          await expect(save, "name and slug should share one Save").toHaveCount(1);
          await expect(save, "an unchanged organization should not be savable").toBeDisabled();
        });

        await test.step("the owner types the old name back", async () => {
          await typeInto(nameInput, "Rename Organization x");
          await expect(save, "a changed name should be savable").toBeEnabled();
          await typeInto(nameInput, "Rename Organization");
          await expect(save, "the unchanged name should not be savable").toBeDisabled();
        });

        await test.step("the owner saves a new name", async () => {
          await typeInto(nameInput, "Rename Organization v2");
          await expect(save, "a changed name should be savable").toBeEnabled();
          await save.click();
          await expect(save, "the saved name should leave nothing to save").toBeDisabled();
          await expect(page, "a name change keeps the address").toHaveURL(
            new RegExp(`/${slug}/settings$`, "u"),
          );
        });

        await test.step("the owner reloads the page", async () => {
          await page.reload();
          await expect(nameInput, "the saved name should be prefilled").toHaveValue(
            "Rename Organization v2",
          );
        });

        expect(
          (await organizationViaApi(apiRequest, organizationId))?.name,
          "the api should store the name",
        ).toBe("Rename Organization v2");
      } finally {
        await deleteOrganizationIfPresent(apiRequest, organizationId);
      }
    },
  );

  test("a name saved elsewhere while the page is open replaces the untouched name field, so Save stays disabled", async ({
    apiRequest,
    context,
    page,
  }) => {
    const slug = uniqueSlug("ts-remote");
    const organizationId = await createOrganization(apiRequest, "Remote Organization", slug);
    const nameInput = page.getByLabel("Organization name");
    const save = organizationSaveButton(page);

    try {
      await test.step("the owner opens settings with the name prefilled", async () => {
        const seenWrites = recordRequests(page, (request) =>
          isOrganizationSeenRequest(request, organizationId),
        );

        await page.clock.install();
        await page.goto(routes.organizationSettings(slug));
        await expect(nameInput).toHaveValue("Remote Organization");
        await expect(save).toBeDisabled();
        await expectHydrated(nameInput, "the name field");
        await expect
          .poll(() => seenWrites.length, {
            message:
              "the page records the organization as seen, which refreshes its cached organizations",
          })
          .toBeGreaterThan(0);
      });

      await test.step("the organization is renamed in another session, and the page reloads its organizations once they go stale", async () => {
        const res = await apiRequest.patch(`/api/organizations/${organizationId}`, {
          data: { name: "Remote Organization v2" },
        });
        expect(res.ok(), `renaming the organization failed: ${await res.text()}`).toBe(true);

        const organizationReads = recordRequests(page, (request) =>
          request.url().endsWith("/api/organizations"),
        );
        await page.clock.fastForward(time.TWO_MINUTES);
        await context.setOffline(true);
        await context.setOffline(false);
        await expect
          .poll(() => organizationReads.length, {
            message: "the page should refetch its organizations",
          })
          .toBeGreaterThan(0);
      });

      await test.step("the name field shows the new name with nothing to save", async () => {
        await expect(nameInput).toHaveValue("Remote Organization v2");
        await expect(save, "the other session's name should not be savable back").toBeDisabled();
      });
    } finally {
      await deleteOrganizationIfPresent(apiRequest, organizationId);
    }
  });

  test("rejects a linky or angle-bracket organization name with an inline error", async ({
    apiRequest,
    page,
  }) => {
    const slug = uniqueSlug("ts-sanitize");
    const organizationId = await createOrganization(apiRequest, "Sanitize Organization", slug);
    const nameInput = page.getByLabel("Organization name");
    const nameSave = organizationSaveButton(page);

    try {
      await page.goto(routes.organizationSettings(slug));
      await expect(nameInput).toHaveValue("Sanitize Organization");

      await test.step("the owner types a name with a link", async () => {
        await typeInto(nameInput, "join www.evil.com");
        await expect(page.getByText("Cannot contain links", { exact: true })).toBeVisible();
        await expect(nameSave, "a linky name should not be savable").toBeDisabled();
      });

      await test.step("the owner types a name with angle brackets", async () => {
        await typeInto(nameInput, "Sanitize <Organization>");
        await expect(
          page.getByText("Cannot contain < or > characters", { exact: true }),
        ).toBeVisible();
        await expect(nameSave, "angle brackets should not be savable").toBeDisabled();
      });

      expect(
        (await organizationViaApi(apiRequest, organizationId))?.name,
        "the api should keep the old name",
      ).toBe("Sanitize Organization");
    } finally {
      await deleteOrganizationIfPresent(apiRequest, organizationId);
    }
  });

  test("changing both name and slug and saving updates both in one request and moves the page to the new slug's URL", async ({
    apiRequest,
    page,
  }) => {
    const slug = uniqueSlug("ts-slugsave");
    const organizationId = await createOrganization(apiRequest, "Slug Save Organization", slug);
    const nameInput = page.getByLabel("Organization name");
    const slugInput = page.getByLabel("Slug");
    const save = organizationSaveButton(page);
    const nextSlug = uniqueSlug("ts-slugsave-next");
    const organizationUpdates = recordRequests(
      page,
      (request) =>
        request.method() === "PATCH" &&
        new URL(request.url()).pathname.endsWith(`/api/organizations/${organizationId}`),
    );

    try {
      await test.step("the owner retypes the current slug", async () => {
        await page.goto(routes.organizationSettings(slug));
        await expect(slugInput).toHaveValue(slug);
        await typeInto(slugInput, `${slug}x`);
        await expect(slugWarning(page), "another slug should warn about old links").toBeVisible();
        await typeInto(slugInput, slug);
        await expect(slugWarning(page), "the own slug breaks no link").toHaveCount(0);
        await expect(save, "the organization's own slug should not be savable").toBeDisabled();
      });

      await test.step("the owner types a new name and a free slug", async () => {
        await typeInto(nameInput, "Slug Save Organization v2");
        await typeInto(slugInput, nextSlug);
        await expect(save, "a new name and an available slug should be savable").toBeEnabled();
      });

      await test.step("the owner saves", async () => {
        await save.click();
        await expect(page, "settings should move to the new slug").toHaveURL(
          new RegExp(`/${nextSlug}/settings$`, "u"),
        );
      });

      await expect(organizationSettingsHeading(page)).toBeVisible();
      await expect(nameInput).toHaveValue("Slug Save Organization v2");
      await expect(slugInput).toHaveValue(nextSlug);
      await expect(leaveDialog(page), "the page's own move should not ask").toHaveCount(0);
      expect(organizationUpdates, "name and slug should save in one request").toHaveLength(1);
      const stored = await organizationViaApi(apiRequest, organizationId);
      expect(
        { name: stored?.name, slug: stored?.slug },
        "the api should store both the name and the slug",
      ).toEqual({ name: "Slug Save Organization v2", slug: nextSlug });
    } finally {
      await deleteOrganizationIfPresent(apiRequest, organizationId);
    }
  });

  test("an uploaded logo shows on Settings and in the switcher, and removing it brings back the initial", async ({
    apiRequest,
    page,
  }) => {
    const name = "Logo Organization";
    const slug = uniqueSlug("ts-logo");
    const organizationId = await createOrganization(apiRequest, name, slug);
    const upload = page.getByRole("button", { name: "Upload", exact: true });
    const remove = page.getByRole("button", { name: "Remove", exact: true });
    const switcher = organizationSwitcherButton(page, name);

    try {
      await stubR2Storage(page);
      await stubCdnLogos(page);

      await test.step("the owner opens settings of an organization without a logo", async () => {
        await page.goto(routes.organizationSettings(slug));
        await expect(upload).toBeEnabled();
        await expect(remove, "there is no logo to remove yet").toHaveCount(0);
        await expect(switcher.getByText("L", { exact: true })).toBeVisible();
      });

      await test.step("the owner picks a PNG", async () => {
        const chooser = page.waitForEvent("filechooser");
        await upload.click();
        await (
          await chooser
        ).setFiles({ buffer: PNG_1X1, mimeType: "image/png", name: "logo.png" });
        await expect(remove, "a saved logo offers Remove").toBeVisible();
        await expect(page.getByRole("main").locator("img")).toBeVisible();
        await expect(switcher.locator("img")).toBeVisible();
      });

      await test.step("the owner removes it", async () => {
        await remove.click();
        await expect(remove).toHaveCount(0);
        await expect(switcher.getByText("L", { exact: true })).toBeVisible();
        await expect(switcher.locator("img")).toHaveCount(0);
      });
    } finally {
      await deleteOrganizationIfPresent(apiRequest, organizationId);
    }
  });

  test("a refused website stays in its field with the reason, a public one saves itself, and a new slug loses neither", async ({
    apiRequest,
    page,
  }) => {
    const slug = uniqueSlug("ts-website");
    const organizationId = await createOrganization(apiRequest, "Website Organization", slug);
    const website = websiteInput(page);
    const saveSlug = organizationSaveButton(page);
    const nextSlug = uniqueSlug("ts-website-next");

    try {
      await seedProductViaApi(apiRequest, organizationId, "finished");

      await test.step("the owner types an address nobody else can open", async () => {
        await page.goto(routes.organizationSettings(slug));
        await expect(website).toHaveValue(`https://${organizationId}.example`);
        await website.fill("localhost");
        await website.press("Enter");
        await expect(website, "the field should be marked").toHaveAttribute("aria-invalid", "true");
        await expect(website, "a failed save should keep the text").toHaveValue("localhost");
      });

      await test.step("a new slug has to wait for it", async () => {
        await typeInto(nameSlugForm(page).getByLabel("Slug"), nextSlug);
        await expect(nameSlugForm(page).getByText(`${nextSlug} is available`)).toBeVisible();
        await expect(nameSlugForm(page).getByRole("alert")).toContainText("Fix your website");
        await expect(saveSlug, "the new slug would lose the website").toBeDisabled();
      });

      await test.step("the owner types a public one, and saves the slug right after", async () => {
        await website.fill("other.example");
        await saveSlug.click();
        await expect(page).toHaveURL(new RegExp(`/${nextSlug}/settings$`, "u"));
        await expect(website).toHaveValue("https://other.example");
      });

      await test.step("the owner types another one, leaves the field, and finds it after a reload", async () => {
        await website.fill("third.example");
        await website.blur();
        await expect(website).toHaveValue("https://third.example");
        await page.reload();
        await expect(website).toHaveValue("https://third.example");
      });
    } finally {
      await deleteOrganizationIfPresent(apiRequest, organizationId);
    }
  });

  test("a profile written from the website is saved, can be undone, and is there after leaving at once", async ({
    apiRequest,
    page,
  }) => {
    const slug = uniqueSlug("ts-profile");
    const organizationId = await createOrganization(apiRequest, "Profile Organization", slug);
    const description = page.getByLabel("Description and value proposition");
    const write = page.getByRole("button", { name: "Write it from my website", exact: true });
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const pageHeading = (name: string) =>
      page.getByRole("heading", { exact: true, level: 1, name });
    const written = {
      description: "Reminds late payers, so small studios get paid on time.",
      keyFeatures: ["Overdue reports"],
    };

    try {
      await seedProductViaApi(apiRequest, organizationId, "finished");
      const before = await productOf(apiRequest, organizationId);
      const draft = {
        ...written,
        fromWebsite: true,
        industry: before?.industry ?? "",
        socialProof: [],
      };
      await page.route("**/product/profile-draft", (route) =>
        route.fulfill({
          headers: CORS_HEADERS,
          json: { data: { draft, status: "written" }, success: true },
        }),
      );
      await page.goto(routes.organizationSettings(slug));
      await sidebarLink(page, "Company profile").click();
      await expect(pageHeading("Company profile")).toBeVisible();
      await expect(description).toHaveValue(before?.description ?? "");

      await test.step("the owner has it written, and takes it back", async () => {
        await write.click();
        await expect(description).toHaveValue(draft.description);
        await expect
          .poll(() => productOf(apiRequest, organizationId), "it should be saved by itself")
          .toMatchObject(written);
        await undo.click();
        await expect(description).toHaveValue(before?.description ?? "");
        await expect
          .poll(() => productOf(apiRequest, organizationId), "Undo should save too")
          .toEqual(before);
      });

      await test.step("the owner has it written again, and opens another page at once", async () => {
        await write.click();
        await expect(description).toHaveValue(draft.description);
        await sidebarLink(page, "Competitors").click();
        await expect(pageHeading("Competitors")).toBeVisible();
        await expect(leaveDialog(page)).toHaveCount(0);
      });

      await test.step("the owner finds it on the way back, also after a reload", async () => {
        await sidebarLink(page, "Company profile").click();
        await expect(description).toHaveValue(draft.description);
        await expect.poll(() => productOf(apiRequest, organizationId)).toMatchObject(written);
        await page.reload();
        await expect(description).toHaveValue(draft.description);
        await expect(page.getByLabel("Edit key feature 1", { exact: true })).toHaveValue(
          "Overdue reports",
        );
      });
    } finally {
      await deleteOrganizationIfPresent(apiRequest, organizationId);
    }
  });

  test("a first targeting starts from a suggestion, can be undone, and every change saves itself", async ({
    apiRequest,
    page,
  }) => {
    const slug = uniqueSlug("ts-targeting");
    const organizationId = await createOrganization(apiRequest, "Targeting Organization", slug);
    const main = page.getByRole("main");
    const openSection = (name: string) => sidebarLink(page, name).click();
    const pageHeading = (name: string) =>
      page.getByRole("heading", { exact: true, level: 1, name });
    const removeButton = (name: string) =>
      main.getByRole("button", { exact: true, name: `Remove ${name}` });
    const suggest = main.getByRole("button", { exact: true, name: "Suggest from my profile" });
    const stored = (message: string) =>
      expect.poll(() => productOf(apiRequest, organizationId), message);
    const draft = {
      targetCompanySizes: ["1-10"],
      targetCompanyTypes: [],
      targetIndustries: ["Design"],
      targetLocations: ["Ireland"],
      targetTitles: ["Studio owner"],
    };

    try {
      await seedProductViaApi(apiRequest, organizationId, "finished");
      await page.route("**/product/targeting-draft*", (route) =>
        route.fulfill({
          headers: CORS_HEADERS,
          json: { data: { draft, status: "written" }, success: true },
        }),
      );

      await test.step("the owner opens Targeting from the leads, which changes nothing", async () => {
        const before = await productOf(apiRequest, organizationId);
        await page.goto(routes.organizationHome(slug));
        await expectLeadsPage(page);
        await openCampaign(page, MAIN_CAMPAIGN);
        await openSection("Targeting");
        await expect(pageHeading("Targeting")).toBeVisible();
        await expect(main.getByLabel("Add job title", { exact: true })).toBeVisible();
        await expect(organizationSaveButton(page), "Targeting saves itself").toHaveCount(0);
        expect(await productOf(apiRequest, organizationId)).toEqual(before);
      });

      await test.step("the owner takes a suggestion, and takes it back", async () => {
        const before = await productOf(apiRequest, organizationId);
        await suggest.click();
        await expect(removeButton("Studio owner")).toBeVisible();
        await expect(
          main.getByText("Suggested from your profile and saved.", { exact: true }),
        ).toBeVisible();
        await stored("the suggestion should be stored by itself").toMatchObject(draft);
        await main.getByRole("button", { exact: true, name: "Undo" }).click();
        await expect(removeButton("Studio owner")).toHaveCount(0);
        await stored("Undo should be stored too").toEqual(before);
      });

      await test.step("the owner takes it again, types another title, and opens another page at once", async () => {
        await suggest.click();
        await expect(removeButton("Studio owner")).toBeVisible();
        await main.getByLabel("Add job title", { exact: true }).fill("Art director");
        await openSection("Signals");
        await expect(pageHeading("Signals")).toBeVisible();
        await expect(leaveDialog(page)).toHaveCount(0);
        await stored("nothing of it should be lost").toMatchObject({
          ...draft,
          targetTitles: ["Studio owner", "Art director"],
          trackedEvents: defaultTrackedEvents,
        });
      });

      await test.step("the owner switches on a buying moment", async () => {
        const jobOpening = main.getByRole("switch", { exact: true, name: "Job opening" });
        await expect(jobOpening).not.toBeChecked();
        await main.getByText("Job opening", { exact: true }).click();
        await expect(jobOpening).toBeChecked();
        await expectAutosaved(main);
        await expect(productOf(apiRequest, organizationId)).resolves.toMatchObject({
          trackedEvents: ["job_change", "funding", "job_opening"],
        });
      });

      await test.step("the owner adds a competitor that can't be watched, and is told after a reload", async () => {
        await openSection("Campaigns");
        await openSection("Competitors");
        await expect(pageHeading("Competitors")).toBeVisible();
        await main.getByRole("button", { exact: true, name: "Add competitor" }).click();
        const dialog = page.getByRole("dialog", { exact: true, name: "Add a competitor" });
        await dialog.getByLabel("Name", { exact: true }).fill("Initech");
        await dialog.getByRole("button", { exact: true, name: "Add" }).click();
        await expect(removeButton("Initech")).toBeVisible();
        await stored("the competitor should be stored by itself").toMatchObject({
          competitors: [{ name: "Initech" }],
        });
        await page.reload();
        await main
          .getByRole("button", { exact: true, name: "About Competitors, needs attention" })
          .click();
        await expect(page.getByText("Huglead can't watch: Initech.")).toBeVisible();
      });

      await test.step("the owner goes back to the leads", async () => {
        await openSection("Leads");
        await expectLeadsPage(page);
      });
    } finally {
      await deleteOrganizationIfPresent(apiRequest, organizationId);
    }
  });

  test("a campaign is opened from its row, changed, and stays open on its other pages and after a reload", async ({
    apiRequest,
    page,
  }) => {
    const slug = uniqueSlug("ts-campaigns");
    const organizationId = await createOrganization(apiRequest, "Campaigns Organization", slug);
    const main = page.getByRole("main");
    const idealCustomer = main.getByLabel("Ideal customer", { exact: true });
    const pageHeading = (name: string) =>
      page.getByRole("heading", { exact: true, level: 1, name });

    try {
      await seedProductViaApi(apiRequest, organizationId, "finished");
      await seedCampaignViaApi(apiRequest, organizationId, { name: "Clinics", status: "paused" });
      const [first] = await campaignsOf(apiRequest, organizationId);
      const firstCustomer = first?.idealCustomer ?? "";

      await test.step("the owner opens the paused campaign, whose menu takes the sidebar", async () => {
        await page.goto(routes.organizationHome(slug));
        await openCampaign(page, "Clinics");
        await expect(
          main.getByText(
            "This campaign is paused. Changes are saved and used when you resume it.",
            {
              exact: true,
            },
          ),
        ).toBeVisible();
        await expect(sidebarLinks(page)).toHaveText([
          "Campaigns",
          "Sequence",
          "Goals",
          "Messages",
          "Targeting",
          "Signals",
          "Keywords",
        ]);
      });

      await test.step("the owner says who it is for, and goes on to Goals at once", async () => {
        await sidebarLink(page, "Targeting").click();
        await expect(idealCustomer).toHaveValue("");
        await idealCustomer.fill("Clinics that lose calls after hours");
        await sidebarLink(page, "Goals").click();
        await expect(pageHeading("Goals")).toBeVisible();
        await expectInCampaign(page, "Clinics");
      });

      await test.step("the owner finds both after a reload", async () => {
        await page.reload();
        await expectInCampaign(page, "Clinics");
        await sidebarLink(page, "Targeting").click();
        await expect(idealCustomer).toHaveValue("Clinics that lose calls after hours");
      });

      await test.step("the owner goes back to the campaigns with the keyboard, and once more with the browser", async () => {
        await sidebarLink(page, "Campaigns").press("Enter");
        await expect(pageHeading("Campaigns")).toBeVisible();
        await expect(sidebarLink(page, "Campaigns")).toBeFocused();
        await expect(sidebarLink(page, "Targeting")).toHaveCount(0);
        await page.goBack();
        await expect(pageHeading("Targeting")).toBeVisible();
        await expect(sidebarLink(page, "Targeting")).toHaveAttribute("aria-current", "page");
        await page.goForward();
        await expect(pageHeading("Campaigns")).toBeVisible();
        await expect(sidebarLink(page, "Leads")).toBeVisible();
      });

      await test.step("the owner opens the first campaign, which kept its own customer", async () => {
        await openCampaign(page, MAIN_CAMPAIGN);
        await sidebarLink(page, "Targeting").click();
        await expect(idealCustomer).toHaveValue(firstCustomer);
      });

      const stored = await campaignsOf(apiRequest, organizationId);
      expect(stored.map(({ idealCustomer: text, state }) => ({ state, text }))).toEqual([
        { state: expect.not.stringMatching("paused"), text: firstCustomer },
        { state: "paused", text: "Clinics that lose calls after hours" },
      ]);
    } finally {
      await deleteOrganizationIfPresent(apiRequest, organizationId);
    }
  });

  test("a campaign is created with a sequence, paused and resumed, and a third active one is refused", async ({
    apiRequest,
    page,
  }) => {
    const slug = uniqueSlug("ts-new-campaign");
    const organizationId = await createOrganization(apiRequest, "Campaign Organization", slug);
    const main = page.getByRole("main");
    const idealCustomer = "Owners of small dental clinics";
    const openCampaigns = async () => {
      await sidebarLink(page, "Campaigns").click();
      await expect(
        page.getByRole("heading", { exact: true, level: 1, name: "Campaigns" }),
      ).toBeVisible();
    };

    try {
      await seedProductViaApi(apiRequest, organizationId, "finished");
      await seedCampaignViaApi(apiRequest, organizationId, { name: "Vets", status: "paused" });

      await test.step("the owner creates a campaign, and is asked to pick a sequence", async () => {
        await page.goto(routes.organizationTargeting(slug));
        await openCampaigns();
        await main.getByRole("button", { exact: true, name: "New campaign" }).click();
        const dialog = page.getByRole("dialog", { exact: true, name: "New campaign" });
        await dialog.getByLabel("Name", { exact: true }).fill("Dental clinics");
        await dialog.getByLabel("Who is it for?", { exact: true }).fill(idealCustomer);
        await dialog.getByRole("button", { exact: true, name: "Create campaign" }).click();
        const choices = main.getByRole("radiogroup", { exact: true, name: "Pick a sequence" });
        await expect(choices.getByRole("radio")).toHaveCount(8);
        await expect(choices.getByRole("radio", { name: "Warm intro" })).toBeChecked();
      });

      await test.step("the owner picks one with the arrow keys, and sees it on the canvas, also after a reload", async () => {
        await main.getByRole("radio", { name: "Warm intro" }).press("ArrowRight");
        await expect(main.getByRole("radio", { name: "Straight to connect" })).toBeChecked();
        await main.getByRole("button", { exact: true, name: "Continue" }).click();
        await expectInCampaign(page, "Dental clinics");
        await expect(main.getByText("Draft", { exact: true })).toBeVisible();
        await page.reload();
        const canvas = main.getByRole("group", { exact: true, name: "Sequence" });
        await expect(canvas.getByRole("button", { name: /^(?:Connect|Message)$/u })).toHaveText([
          "Connect",
          "Message",
          "Message",
        ]);
        await expect(canvas.getByRole("button", { name: /, change the timing$/u })).toHaveText([
          "Right away",
          "3 hours",
        ]);
      });

      await test.step("the owner finds whom it is for on its Targeting page", async () => {
        await sidebarLink(page, "Targeting").click();
        await expectInCampaign(page, "Dental clinics");
        await expect(main.getByLabel("Ideal customer", { exact: true })).toHaveValue(idealCustomer);
      });

      await test.step("the owner is offered a suggestion, because none could be made", async () => {
        await expect(
          main.getByRole("button", { exact: true, name: "Suggest from my profile" }),
        ).toBeVisible();
      });

      await test.step("the owner pauses it, and resumes it", async () => {
        await openCampaigns();
        await expect(
          campaignRow(page, "Dental clinics").getByText("LinkedIn", { exact: true }),
        ).toBeVisible();
        await chooseRowMenuItem(main, "Dental clinics", "Pause search");
        await expect(
          page.getByText("Paused. Its leads stay in your list.", { exact: true }),
        ).toBeVisible();
        await chooseRowMenuItem(main, "Dental clinics", "Resume search");
        await expectRowMenuItems(main, "Dental clinics", ["Rename", "Pause search"]);
      });

      await test.step("a click on another row only closes an open menu", async () => {
        const button = main.getByRole("button", { exact: true, name: "Actions for Vets" });
        await button.click();
        await expect(button).toHaveAttribute("aria-expanded", "true");
        await campaignRow(page, MAIN_CAMPAIGN).click();
        await expect(button).toHaveAttribute("aria-expanded", "false");
      });

      await test.step("the owner can't resume a third one", async () => {
        await chooseRowMenuItem(main, "Vets", "Resume search");
        await expect(
          page.getByText("2 campaigns can be active at a time. Pause one first.", { exact: true }),
        ).toBeVisible();
        await expectRowMenuItems(main, "Vets", ["Rename", "Resume search"]);
      });

      const stored = await campaignsOf(apiRequest, organizationId);
      expect(stored.map(({ name, state }) => ({ name, isPaused: state === "paused" }))).toEqual([
        { name: MAIN_CAMPAIGN, isPaused: false },
        { name: "Vets", isPaused: true },
        { name: "Dental clinics", isPaused: false },
      ]);
    } finally {
      await deleteOrganizationIfPresent(apiRequest, organizationId);
    }
  });

  test("a failed save keeps the typed name, and leaving it asks first, by a link and by Back", async ({
    apiRequest,
    context,
    page,
  }) => {
    const slug = uniqueSlug("ts-unsaved");
    const organizationId = await createOrganization(apiRequest, "Unsaved Organization", slug);
    const nameInput = page.getByLabel("Organization name");
    const members = sidebarLink(page, "Members");
    const stay = leaveDialog(page).getByRole("button", { name: "Stay", exact: true });

    try {
      await test.step("the owner saves a new name without a connection", async () => {
        await page.goto(routes.organizationMcp(slug));
        await sidebarLink(page, "Settings").click();
        await expect(nameInput).toHaveValue("Unsaved Organization");
        await typeInto(nameInput, "Unsaved Organization v2");
        await context.setOffline(true);
        await organizationSaveButton(page).click();
        await expect(
          page.getByText("Failed to update the organization", { exact: true }),
        ).toBeVisible();
        await context.setOffline(false);
        await expect(nameInput, "a failed save should keep the name").toHaveValue(
          "Unsaved Organization v2",
        );
      });

      await test.step("the owner opens Members, and stays", async () => {
        await members.click();
        await expect(stay, "Stay should be the default").toBeFocused();
        await stay.click();
        await expect(leaveDialog(page)).toHaveCount(0);
        await expect(nameInput).toHaveValue("Unsaved Organization v2");
      });

      await test.step("the owner goes back, and stays", async () => {
        await page.evaluate(() => window.history.back());
        await stay.click();
        await expect(leaveDialog(page)).toHaveCount(0);
        await expect(nameInput).toHaveValue("Unsaved Organization v2");
      });

      await test.step("the owner opens Members, and leaves", async () => {
        await members.click();
        await leaveDialog(page).getByRole("button", { name: "Leave", exact: true }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
      });

      await test.step("the owner returns to the saved name, and leaves without a question", async () => {
        await sidebarLink(page, "Settings").click();
        await expect(nameInput).toHaveValue("Unsaved Organization");
        await members.click();
        await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
      });
    } finally {
      await deleteOrganizationIfPresent(apiRequest, organizationId);
    }
  });

  test("an organization can be deleted with a strong type-the-name confirmation, also with an unsaved name", async ({
    apiRequest,
    page,
  }) => {
    const slug = uniqueSlug("ts-del");
    const organizationId = await createOrganization(apiRequest, "Deletable Organization", slug);

    try {
      await test.step("the owner leaves a new name unsaved and deletes the organization", async () => {
        await page.goto(routes.organizationSettings(slug));
        await expect(page.getByLabel("Organization name")).toHaveValue("Deletable Organization");
        await typeInto(page.getByLabel("Organization name"), "Deletable Organization v2");
        await confirmDelete(page, "Deletable Organization");
      });

      await expectLeadsPage(page);
      await expect(leaveDialog(page), "a deleted organization has nothing to save").toHaveCount(0);
      expect(
        await organizationViaApi(apiRequest, organizationId),
        "the api should no longer list the deleted organization",
      ).toBeUndefined();
    } finally {
      await deleteOrganizationIfPresent(apiRequest, organizationId);
    }
  });

  test("an owner's only organization cannot be deleted, and Delete organization says so in a dialog", async ({
    browser,
  }) => {
    const soloRequest = await signUpThrowawayAccount();
    const slug = uniqueSlug("ts-only");
    let soloContext: BrowserContext | undefined;

    try {
      const organizationId = await createOrganization(soloRequest, "Only Organization", slug);
      soloContext = await browser.newContext({
        baseURL: webOrigin,
        storageState: await soloRequest.storageState(),
      });
      await seedConsentCookie(soloContext);
      await closeBetaPopups(soloContext);
      const page = await soloContext.newPage();
      const dialog = deleteDialog(page);
      const reason = page.getByText("You can't delete your only organization.", { exact: true });
      const waysBack = [
        { name: "OK", take: () => dialog.getByRole("button", { exact: true, name: "OK" }).click() },
        {
          name: "the close button",
          take: () => dialog.getByRole("button", { exact: true, name: "Close" }).click(),
        },
        { name: "Escape", take: () => page.keyboard.press("Escape") },
      ];

      await test.step("the owner of a single empty organization opens its settings", async () => {
        await page.goto(routes.organizationSettings(slug));
        await expect(deleteOrganizationButton(page)).toBeEnabled();
        await expect(reason).toHaveCount(0);
      });

      for (const { name, take } of waysBack) {
        await test.step(`the owner tries to delete it, reads why not, and goes back with ${name}`, async () => {
          await deleteOrganizationButton(page).click();
          await expect(dialog.filter({ has: reason })).toBeVisible();
          await take();
          await expect(dialog).toHaveCount(0);
        });
      }

      expect((await listOrganizations(soloRequest)).map(({ id }) => id)).toEqual([organizationId]);
    } finally {
      try {
        await soloContext?.close();
      } finally {
        await soloRequest.dispose();
      }
    }
  });
});

test.describe("Organization settings page (owner who never paid)", () => {
  test("renames, re-addresses and deletes an organization that never paid, which makes room for another", async ({
    browser,
  }) => {
    const tag = subjectTag();
    const founder = await signUpSubject(tag, "Unpaid");
    let context: BrowserContext | undefined;

    try {
      const first = await createSubjectOrganization(founder, tag, { label: "First", noPlan: true });
      const second = await createSubjectOrganization(founder, tag, {
        label: "Second",
        noPlan: true,
      });
      const opened = await openSubjectPage(browser, founder);
      context = opened.context;
      const { page } = opened;
      const nextSlug = uniqueSlug("ts-unpaid");

      await test.step("a third organization is refused, which leads to the second one's settings", async () => {
        await page.goto(routes.onboardingNewOrganization);
        await page.getByRole("button", { name: "I don't have a website", exact: true }).click();
        await page
          .getByRole("alert")
          .filter({ hasText: "in its settings" })
          .getByRole("link", { name: `${second.name} settings`, exact: true })
          .click();
        await expect(page.getByLabel("Organization name")).toHaveValue(second.name);
      });

      await test.step("the owner renames it and changes its slug", async () => {
        await typeInto(page.getByLabel("Organization name"), "Never Paid Organization");
        await typeInto(page.getByLabel("Slug"), nextSlug);
        await expect(slugWarning(page)).toBeVisible();
        await organizationSaveButton(page).click();
        await expect(page).toHaveURL(
          (url) => url.pathname === routes.organizationSettings(nextSlug),
        );
        await expect(page.getByLabel("Organization name")).toHaveValue("Never Paid Organization");
      });

      await test.step("the owner deletes it, and starts another", async () => {
        await confirmDelete(page, "Never Paid Organization");
        await expect
          .poll(async () => (await listOrganizations(founder.apiRequest)).map(({ id }) => id))
          .toEqual([first.id]);
        await page.goto(routes.onboardingNewOrganization);
        await startWithoutWebsite(page);
        expect(await listOrganizations(founder.apiRequest)).toHaveLength(2);
      });
    } finally {
      await context?.close();
      await disposeSubjects([founder]);
    }
  });
});

test.describe("Organization settings page (member)", () => {
  test("a member reads the organization name, slug and website but cannot edit or delete the organization", async ({
    apiRequest,
    browser,
  }) => {
    const slug = uniqueSlug("ts-member");
    const organizationId = await createOrganization(apiRequest, "Member View Organization", slug);
    let mate: Colleague | undefined;
    let mateContext: BrowserContext | undefined;

    try {
      await seedProductViaApi(apiRequest, organizationId, "finished");
      const targeted = await apiRequest.patch(`/api/organizations/${organizationId}/product`, {
        data: { targetTitles: ["Studio owner"] },
      });
      expect(targeted.ok(), `choosing a title failed: ${await targeted.text()}`).toBe(true);
      const colleague = await addColleague(apiRequest, organizationId);
      mate = colleague;
      mateContext = await browser.newContext({
        baseURL: webOrigin,
        storageState: await colleague.apiRequest.storageState(),
      });
      await seedConsentCookie(mateContext);
      await closeBetaPopups(mateContext);
      const page = await mateContext.newPage();
      const main = page.getByRole("main");

      await test.step("the member opens organization settings", async () => {
        await page.goto(routes.organizationSettings(slug));

        await expect(organizationSettingsHeading(page)).toBeVisible();
        await expect(main.getByText("Member View Organization", { exact: true })).toBeVisible();
        await expect(main.getByText(slug, { exact: true })).toBeVisible();
        await expect(
          main.getByText(`https://${organizationId}.example`, { exact: true }),
        ).toBeVisible();
      });

      await test.step("the member finds nothing to edit or delete", async () => {
        await expect(
          page.getByLabel("Organization name"),
          "a member should get no name field",
        ).toHaveCount(0);
        await expect(page.getByLabel("Slug"), "a member should get no slug field").toHaveCount(0);
        await expect(websiteInput(page), "a member should get no website field").toHaveCount(0);
        await expect(
          main.getByRole("button", { name: "Upload", exact: true }),
          "a member should not be offered a logo upload",
        ).toHaveCount(0);
        await expect(
          main.getByRole("button", { name: "Save", exact: true }),
          "a member should get no Save",
        ).toHaveCount(0);
        await expect(
          deleteOrganizationButton(page),
          "a member should not be offered delete",
        ).toHaveCount(0);
      });

      await test.step("the member reads who Huglead looks for, and can't change it", async () => {
        await expect(sidebarGroupLinks(page, "Organization")).toHaveText([
          "Settings",
          "Members",
          "MCP",
          "Sending accounts",
          "Domains",
        ]);
        await openCampaign(page, MAIN_CAMPAIGN);
        await sidebarLink(page, "Targeting").click();
        await expect(page.getByRole("heading", { level: 1, name: "Targeting" })).toBeVisible();
        await expect(main.getByText("Studio owner", { exact: true })).toBeVisible();
        await expect(main.getByLabel("Add job title", { exact: true })).toHaveCount(0);
      });
    } finally {
      await mateContext?.close();
      if (mate !== undefined) {
        await removeColleague(apiRequest, organizationId, mate);
      }
      await deleteOrganizationIfPresent(apiRequest, organizationId);
    }
  });
});
