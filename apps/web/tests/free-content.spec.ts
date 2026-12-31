import { e2e, httpStatus, routes, time } from "@huglead/shared/constants";
import { OrganizationResponseSchema } from "@huglead/shared/dtos";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import * as z from "zod";
import { expect, test } from "./fixtures";
import { fakeAdaptlyPostOrigin } from "./ports";
import { seedProductViaApi } from "./support/organization-product";
import { expectHydrated } from "./support/react-hydration";
import { sidebarLink } from "./support/sidebar";
import { uniqueSlug } from "./support/unique";

const LivePostsSchema = z.array(
  z.object({ link: z.string().nullable(), platform: z.string(), text: z.string() }),
);

async function seedContentViaApi(
  ownerRequest: APIRequestContext,
  organizationId: string,
): Promise<void> {
  const res = await ownerRequest.put(`/api/e2e/organizations/${organizationId}/content`, {
    headers: { [e2e.ORGANIZATION_FIXTURE_ACCESS_HEADER]: e2e.ORGANIZATION_FIXTURE_ACCESS_VALUE },
  });

  expect(res.ok(), `seeding the content failed: ${await res.text()}`).toBe(true);
}

function button(scope: Locator | Page, name: string): Locator {
  return scope.getByRole("button", { exact: true, name });
}

async function pressMainButton(page: Page, post: Locator, name: string): Promise<void> {
  await expect(button(post, name)).toBeVisible();
  await page.clock.fastForward(time.ONE_SECOND);
  await button(post, name).click();
}

test("a member connects LinkedIn and X, edits a draft, schedules it, takes it back and posts it", async ({
  apiRequest,
  page,
}) => {
  const slug = uniqueSlug("free-content");
  const words = `Fourteen empty days a year. (${slug})`;
  const created = await apiRequest.post("/api/organizations", {
    data: { name: "Content Organization", slug },
  });
  expect(created.status(), "the organization should be created").toBe(httpStatus.CREATED);
  const { id } = OrganizationResponseSchema.parse(await created.json()).data;

  const accounts = page.getByRole("dialog", { exact: true, name: "Accounts" });
  const post = page.getByRole("dialog").filter({ has: page.getByRole("textbox") });
  const drafts = page.getByRole("region", { name: /^Drafts/ });
  const scheduled = page
    .getByRole("main")
    .getByRole("link", { name: /^Scheduled, Tomorrow, 10:00 am/ });

  try {
    await seedProductViaApi(apiRequest, id, "finished");
    await seedContentViaApi(apiRequest, id);

    await page.clock.install();

    await test.step("connects LinkedIn and X on AdaptlyPost's page", async () => {
      await page.goto(routes.organizationHome(slug));
      await sidebarLink(page, "Free content 1 draft").click();
      const connect = button(page, "Connect an account");
      await expectHydrated(connect, "the note about the accounts");
      await connect.click();

      for (const network of ["LinkedIn", "X"]) {
        await button(accounts, `Connect ${network}`).click();
        await button(page, "Log in").click();
        await expect(page, "AdaptlyPost's parameters should leave the address").toHaveURL(
          ({ pathname, search }) =>
            pathname === routes.organizationFreeContent(slug) && search === "",
        );
        await expect(button(accounts, `${network} options`)).toBeVisible();
      }

      await button(accounts, "Close").click();
      await expect(accounts).toHaveCount(0);
    });

    await test.step("edits the draft, adds the story's link and schedules it", async () => {
      await drafts.getByRole("link").click();
      await expect(post.getByRole("textbox")).toHaveValue(/^Fourteen working days a year\./);
      await button(post, "Add story link").click();
      await expect(button(post, "Remove the story link")).toBeVisible();
      await post.getByRole("textbox").fill(words);
      await expect(post.getByText("Saved", { exact: true })).toBeVisible();
      await pressMainButton(page, post, "Schedule");

      await expect(post).toHaveCount(0);
      await expect(
        page.getByText("Scheduled for tomorrow, 10:00 am", { exact: true }),
      ).toBeVisible();
      await expect(scheduled).toBeVisible();
      await expect(drafts).toHaveCount(0);
    });

    await test.step("takes it back to the drafts", async () => {
      await scheduled.click();
      await expect(post.getByRole("textbox")).toHaveValue(words);
      await pressMainButton(page, post, "Unschedule");

      await expect(page.getByText("Moved to drafts", { exact: true })).toBeVisible();
      await expect(button(post, "Schedule")).toBeVisible();
      await expect(scheduled).toHaveCount(0);
    });

    await test.step("posts it now", async () => {
      await button(post, "More options").click();
      await page.getByRole("menuitem", { exact: true, name: "Post now" }).click();
      await expect(post.getByText("Goes out right away", { exact: true })).toBeVisible();
      await pressMainButton(page, post, "Post");

      await expect(post).toHaveCount(0);
      await expect(page.getByText("Posted to LinkedIn and X", { exact: true })).toBeVisible();
      await expect(
        page.getByRole("main").getByRole("link", { name: /^Posted, Today, .+, LinkedIn and X: / }),
      ).toBeVisible();
    });

    await test.step("has the edited words live, with the story's link", async () => {
      const answer = await apiRequest.get(`${fakeAdaptlyPostOrigin}/live`);
      const live = LivePostsSchema.parse(await answer.json());
      expect(live.filter(({ text }) => text === words)).toEqual([
        { link: "https://news.example/0", platform: "LINKEDIN", text: words },
      ]);
    });
  } finally {
    await apiRequest.delete(`/api/organizations/${id}`);
  }
});
