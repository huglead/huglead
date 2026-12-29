import { httpStatus, routes } from "@huglead/shared/constants";
import {
  OrganizationResponseSchema,
  type SendingAccountState,
  SendingResponseSchema,
} from "@huglead/shared/dtos";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { fakeUnipileOrigin } from "./ports";
import { seedProductViaApi } from "./support/organization-product";
import { expectHydrated } from "./support/react-hydration";
import { sidebarLink } from "./support/sidebar";
import { uniqueSlug } from "./support/unique";

const PERSON = "Ada Lovelace";

function accountRow(page: Page, label: string): Locator {
  return page.getByRole("main").getByRole("listitem").filter({ hasText: label });
}

function goToUnipile(page: Page): Locator {
  return page.getByRole("dialog").getByRole("button", { exact: true, name: "Go to Unipile" });
}

function logInButton(page: Page): Locator {
  return page.getByRole("button", { exact: true, name: "Log in" });
}

async function expectSendingPage(page: Page, slug: string): Promise<void> {
  await expect(page, "Unipile's parameters should leave the address").toHaveURL(
    ({ pathname, search }) => pathname === routes.organizationSending(slug) && search === "",
  );
  await expect(
    page.getByRole("heading", { exact: true, level: 1, name: "Sending accounts" }),
  ).toBeVisible();
}

async function linkedInState(
  apiRequest: APIRequestContext,
  organizationId: string,
): Promise<SendingAccountState | undefined> {
  const answer = await apiRequest.get(`/api/organizations/${organizationId}/sending`);
  const { data } = SendingResponseSchema.parse(await answer.json());

  return data.status === "on"
    ? data.accounts.find(({ kind }) => kind === "linkedin")?.state
    : undefined;
}

test("a member connects LinkedIn, logs in again after losing the session, reads why a mailbox was refused, and disconnects", async ({
  apiRequest,
  page,
}) => {
  const slug = uniqueSlug("sending");
  const created = await apiRequest.post("/api/organizations", {
    data: { name: "Sending Organization", slug },
  });
  expect(created.status(), "the organization should be created").toBe(httpStatus.CREATED);
  const { id } = OrganizationResponseSchema.parse(await created.json()).data;

  const linkedIn = accountRow(page, "LinkedIn");
  const email = accountRow(page, "Email");
  const connectLinkedIn = page.getByRole("button", { exact: true, name: "Connect LinkedIn" });
  const dialog = page.getByRole("dialog", { exact: true, name: "Before you connect LinkedIn" });

  try {
    await seedProductViaApi(apiRequest, id, "finished");

    await test.step("opens the page from the sidebar", async () => {
      await page.goto(routes.organizationMembers(slug));
      await sidebarLink(page, "Sending accounts").click();
      await expectSendingPage(page, slug);
      await expect(linkedIn.getByText("Not connected", { exact: true })).toBeVisible();
      await expect(email.getByText("Not connected", { exact: true })).toBeVisible();
    });

    await test.step("reads the warning and backs out twice, which connects nothing", async () => {
      await expectHydrated(connectLinkedIn, "the LinkedIn row");
      await connectLinkedIn.click();
      await expect(goToUnipile(page), "it should wait for the box").toBeDisabled();
      await dialog.getByRole("checkbox").click();
      await expect(goToUnipile(page)).toBeEnabled();
      await dialog.getByRole("button", { exact: true, name: "Cancel" }).click();
      await expect(dialog).toHaveCount(0);

      await connectLinkedIn.click();
      await expect(goToUnipile(page), "the box should be empty again").toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(linkedIn.getByText("Not connected", { exact: true })).toBeVisible();
    });

    const accountId = await test.step("logs in at Unipile and is connected", async () => {
      await connectLinkedIn.click();
      await dialog.getByRole("checkbox").click();
      await goToUnipile(page).click();

      const returning = page.waitForRequest(/account_id=/u);
      await logInButton(page).click();
      const returnUrl = new URL((await returning).url());

      await expectSendingPage(page, slug);
      await expect(linkedIn.getByText("Connected", { exact: true })).toBeVisible();
      await expect(linkedIn.getByText(PERSON, { exact: true })).toBeVisible();
      await expect(connectLinkedIn).toHaveCount(0);

      return returnUrl.searchParams.get("account_id") ?? "";
    });

    await test.step("loses the session, logs in again and has the same account", async () => {
      const lost = await apiRequest.post(
        `${fakeUnipileOrigin}/accounts/${accountId}/status/disconnected`,
      );
      expect(lost.ok(), "the fake should end the session").toBe(true);
      await expect.poll(() => linkedInState(apiRequest, id)).toBe("signed_out");

      await page.reload();
      await expect(linkedIn.getByText("Signed out", { exact: true })).toBeVisible();
      const reconnect = page.getByRole("button", { name: "Reconnect LinkedIn" });
      await expectHydrated(reconnect, "the signed-out row");
      await reconnect.click();
      await logInButton(page).click();

      await expectSendingPage(page, slug);
      await expect(linkedIn.getByText("Connected", { exact: true })).toBeVisible();
      await expect(linkedIn.getByText(PERSON, { exact: true })).toBeVisible();
    });

    await test.step("is told why a mailbox was refused, and can connect again", async () => {
      const connectEmail = page.getByRole("button", { exact: true, name: "Connect Email" });
      await connectEmail.click();
      await goToUnipile(page).click();
      await expect(logInButton(page)).toBeVisible();
      await page.goto(`${page.url()}?error=api/already_exists`);
      const returned = page.waitForResponse(/error_detail=/u);
      await logInButton(page).click();
      expect(
        (await returned).status(),
        "no page should load with another account's id in its address",
      ).toBe(httpStatus.TEMPORARY_REDIRECT);

      await expectSendingPage(page, slug);
      await expect(page.getByRole("main").getByRole("alert")).toHaveText(
        "This account is already connected to Huglead, maybe in another organization.",
      );
      await expect(connectEmail).toBeEnabled();
      await expect(linkedIn.getByText("Connected", { exact: true })).toBeVisible();
    });

    await test.step("disconnects LinkedIn, which is then gone at Unipile too", async () => {
      const disconnect = page.getByRole("button", { exact: true, name: "Disconnect LinkedIn" });
      const question = page.getByRole("dialog", { exact: true, name: "Disconnect LinkedIn?" });
      await expectHydrated(disconnect, "the connected row");
      await disconnect.click();
      await question.getByRole("button", { exact: true, name: "Cancel" }).click();
      await expect(question).toHaveCount(0);
      await expect(linkedIn.getByText("Connected", { exact: true })).toBeVisible();

      await disconnect.click();
      await question.getByRole("button", { exact: true, name: "Disconnect" }).click();

      await expect(linkedIn.getByText("Not connected", { exact: true })).toBeVisible();
      await expect(question).toHaveCount(0);
      await expect(connectLinkedIn).toBeEnabled();
      await expect
        .poll(async () =>
          (await apiRequest.get(`${fakeUnipileOrigin}/accounts/${accountId}`)).status(),
        )
        .toBe(httpStatus.NOT_FOUND);
    });
  } finally {
    await apiRequest.delete(`/api/organizations/${id}`);
  }
});
