import { httpStatus, routes } from "@huglead/shared/constants";
import {
  LeadListResponseSchema,
  LeadResponseSchema,
  type LeadStatus,
  type LeadSummaryDto,
  OrganizationResponseSchema,
  type SendingAccountState,
  SendingResponseSchema,
} from "@huglead/shared/dtos";
import type { SaveMessageStyleBody } from "@huglead/shared/validators";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import * as z from "zod";
import { expect, test } from "./fixtures";
import { fakeUnipileOrigin } from "./ports";
import { seedLeadsViaApi } from "./support/leads-page";
import { seedProductViaApi } from "./support/organization-product";
import { expectHydrated } from "./support/react-hydration";
import { sidebarLink } from "./support/sidebar";
import { openTab } from "./support/tabs";
import { uniqueSlug } from "./support/unique";

const PERSON = "Ada Lovelace";
const FIRST_LEAD = "Robin Vale";
const SECOND_LEAD = "Sam Hollis";
const SUBJECT = "Your invoices";
const TEXT = "Seeded product does this. How do you handle it today?";
const ANSWER = "By hand. <b>Show me</b>";
const REPLY = "Does Thursday work?";
const DIRECT_TEXT = "Hi Sam, saw you asked for a simpler way to send reminders. Worth a look?";

const LinkedinPersonSchema = z.object({ requests: z.number(), texts: z.array(z.string()) });

const SentEmailsSchema = z.array(z.object({ plain_text: z.string(), subject: z.string() }));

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

async function leadsOf(
  apiRequest: APIRequestContext,
  organizationId: string,
): Promise<LeadSummaryDto[]> {
  const listed = await apiRequest.get(`/api/organizations/${organizationId}/leads`);
  return LeadListResponseSchema.parse(await listed.json()).data.leads;
}

async function expectStatus(
  apiRequest: APIRequestContext,
  organizationId: string,
  leadName: string,
  status: LeadStatus,
): Promise<void> {
  await expect
    .poll(
      async () =>
        (await leadsOf(apiRequest, organizationId)).find(({ name }) => name === leadName)?.status,
    )
    .toBe(status);
}

async function writeEmailsViaApi(
  ownerRequest: APIRequestContext,
  organizationId: string,
  addresses: ReadonlyMap<string, string>,
): Promise<void> {
  const organizationPath = `/api/organizations/${organizationId}`;
  const style: SaveMessageStyleBody = { mode: "template", subject: SUBJECT, text: TEXT };
  const saved = await ownerRequest.put(`${organizationPath}/messages`, { data: style });
  expect(saved.ok(), `saving the template failed: ${await saved.text()}`).toBe(true);

  for (const { id, name } of await leadsOf(ownerRequest, organizationId)) {
    const leadPath = `${organizationPath}/leads/${id}`;
    const ready = await ownerRequest.put(`${leadPath}/status`, { data: { status: "ready" } });
    expect(ready.ok(), `making ${name} ready failed: ${await ready.text()}`).toBe(true);

    const email = addresses.get(name);
    const added = await ownerRequest.patch(`${leadPath}/contact`, { data: { email } });
    expect(added.ok(), `adding an email to ${name} failed: ${await added.text()}`).toBe(true);
  }
}

async function emailsSentTo(
  apiRequest: APIRequestContext,
  address: string,
): Promise<z.infer<typeof SentEmailsSchema>> {
  const answer = await apiRequest.get(`${fakeUnipileOrigin}/emails/${address}`);
  return SentEmailsSchema.parse(await answer.json());
}

async function openLead(page: Page, slug: string, name: string): Promise<Locator> {
  await page.goto(routes.organizationHome(slug));
  const lead = page.getByRole("link", { exact: true, name });
  await expectHydrated(lead, `the lead ${name}`);
  await lead.click();

  return page.getByRole("dialog", { exact: true, name });
}

async function openEmail(page: Page, slug: string, name: string): Promise<Locator> {
  const panel = await openLead(page, slug, name);
  await openTab(page, "Email");

  return panel;
}

async function connectAccount(
  page: Page,
  slug: string,
  label: "Email" | "LinkedIn",
): Promise<void> {
  await expectSendingPage(page, slug);
  const connect = page.getByRole("button", { exact: true, name: `Connect ${label}` });
  await expectHydrated(connect, `the ${label} row`);
  await connect.click();

  if (label === "LinkedIn") {
    await page.getByRole("dialog").getByRole("checkbox").click();
  }

  await goToUnipile(page).click();
  await logInButton(page).click();
  await expectSendingPage(page, slug);
  await expect(accountRow(page, label).getByText("Connected", { exact: true })).toBeVisible();
}

async function joinLinkedinViaApi(
  apiRequest: APIRequestContext,
  organizationId: string,
  leadName: string,
): Promise<string> {
  const lead = (await leadsOf(apiRequest, organizationId)).find(({ name }) => name === leadName);
  const leadPath = `/api/organizations/${organizationId}/leads/${lead?.id ?? ""}`;
  const ready = await apiRequest.put(`${leadPath}/status`, { data: { status: "ready" } });
  expect(ready.ok(), `making ${leadName} ready failed: ${await ready.text()}`).toBe(true);

  const opened = await apiRequest.get(leadPath);
  const { messages } = LeadResponseSchema.parse(await opened.json()).data;
  const address = messages.find(({ channel }) => channel === "direct")?.sendTo ?? "";
  const slug = new URL(address).pathname.split("/").at(-1) ?? "";
  const joined = await apiRequest.put(`${fakeUnipileOrigin}/linkedin/people/${slug}`, {
    data: { name: leadName },
  });
  expect(joined.ok(), "the fake should know the lead").toBe(true);

  return `${fakeUnipileOrigin}/linkedin/people/${slug}`;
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

test("a member sends an email from the lead, reads why one wasn't sent, never gets a second one out, and answers the lead", async ({
  apiRequest,
  page,
}) => {
  const slug = uniqueSlug("send-email");
  const firstAddress = `robin@${slug}.example`;
  const secondAddress = `sam@${slug}.example`;
  const created = await apiRequest.post("/api/organizations", {
    data: { name: "Email Organization", slug },
  });
  expect(created.status(), "the organization should be created").toBe(httpStatus.CREATED);
  const { id } = OrganizationResponseSchema.parse(await created.json()).data;

  try {
    await seedLeadsViaApi(apiRequest, id);
    await writeEmailsViaApi(
      apiRequest,
      id,
      new Map([
        [FIRST_LEAD, firstAddress],
        [SECOND_LEAD, secondAddress],
      ]),
    );

    await test.step("connects a mailbox from the lead's email, which isn't sent before", async () => {
      const panel = await openEmail(page, slug, FIRST_LEAD);
      await panel.getByRole("button", { exact: true, name: "Send email" }).click();
      const prompt = page.getByRole("dialog", { exact: true, name: "Your email isn't connected" });
      await expect(prompt).toBeVisible();
      expect(await emailsSentTo(apiRequest, firstAddress)).toEqual([]);
      await prompt.getByRole("link", { exact: true, name: "Connect email" }).click();
      await connectAccount(page, slug, "Email");
    });

    await test.step("reads that the provider refused the email, and sends it with a new press", async () => {
      const panel = await openEmail(page, slug, FIRST_LEAD);
      const send = panel.getByRole("button", { exact: true, name: "Send email" });
      await expect(send).toBeVisible();
      await expect(panel.getByRole("link", { exact: true, name: "Open email" })).toHaveCount(0);
      await apiRequest.post(`${fakeUnipileOrigin}/emails/next/refused`);
      await send.click();
      await expect(panel.getByText("Your mail provider refused this email.")).toBeVisible();
      await expect(panel.getByText("Ready", { exact: true })).toBeVisible();

      await send.click();
      await expect(panel.getByText("Sent", { exact: true })).toBeVisible();
      await expect(panel.getByText("Contacted", { exact: true })).toBeVisible();
      await expect(send).toHaveCount(0);
      await expect(panel.getByRole("button", { exact: true, name: "Undo" })).toHaveCount(0);
      await expect(panel.getByRole("textbox")).toHaveCount(0);
      expect(await emailsSentTo(apiRequest, firstAddress)).toEqual([
        { plain_text: TEXT, subject: SUBJECT },
      ]);
    });

    await test.step("can't send again while nobody knows whether the email went out", async () => {
      const panel = await openEmail(page, slug, SECOND_LEAD);
      await apiRequest.post(`${fakeUnipileOrigin}/emails/next/lost`);
      await panel.getByRole("button", { exact: true, name: "Send email" }).click();
      await expect(panel.getByText("Checking whether it was sent…")).toBeVisible();
      await page.reload();
      await openTab(page, "Email");

      await expect(panel.getByText("Checking whether it was sent…")).toBeVisible();
      await expect(panel.getByRole("button", { name: /^Send/u })).toHaveCount(0);
      expect(await emailsSentTo(apiRequest, secondAddress)).toHaveLength(1);
    });

    await test.step("reads what the lead answered, and answers in the panel", async () => {
      const answered = await apiRequest.post(
        `${fakeUnipileOrigin}/emails/${secondAddress}/answer`,
        {
          data: ANSWER,
          headers: { "Content-Type": "text/plain" },
        },
      );
      expect(answered.ok(), "the fake should deliver the answer").toBe(true);
      await expectStatus(apiRequest, id, SECOND_LEAD, "replied");
      const panel = await openEmail(page, slug, SECOND_LEAD);
      await expect(panel.getByRole("heading", { name: /^Sam replied/u })).toBeVisible();
      await expect(panel.getByText(ANSWER, { exact: true })).toBeVisible();

      const box = panel.getByRole("textbox", { exact: true, name: "Write your answer" });
      await box.fill(REPLY);
      await panel.getByRole("button", { exact: true, name: "Send reply" }).click();
      await expect(panel.getByRole("heading", { name: /^You replied/u })).toBeVisible();
      await expect(panel.getByText(REPLY, { exact: true })).toBeVisible();
      await expect(box).toHaveValue("");
      expect(await emailsSentTo(apiRequest, secondAddress)).toEqual([
        { plain_text: TEXT, subject: SUBJECT },
        { plain_text: REPLY, subject: `Re: ${SUBJECT}` },
      ]);
    });

    await test.step("reads that the first email bounced", async () => {
      const bounced = await apiRequest.post(`${fakeUnipileOrigin}/emails/${firstAddress}/bounce`);
      expect(bounced.ok(), "the fake should report the bounce").toBe(true);
      await expectStatus(apiRequest, id, FIRST_LEAD, "ready");
      const panel = await openEmail(page, slug, FIRST_LEAD);

      await expect(panel.getByText("This address doesn't work.")).toBeVisible();
      await expect(panel.getByText("Ready", { exact: true })).toBeVisible();
      await expect(panel.getByRole("button", { name: /^Send/u })).toHaveCount(0);
    });
  } finally {
    await apiRequest.delete(`/api/organizations/${id}`);
  }
});

test("a member connects LinkedIn, asks a stranger to connect, writes once they accept, and answers them", async ({
  apiRequest,
  page,
}) => {
  const slug = uniqueSlug("linkedin");
  const created = await apiRequest.post("/api/organizations", {
    data: { name: "LinkedIn Organization", slug },
  });
  expect(created.status(), "the organization should be created").toBe(httpStatus.CREATED);
  const { id } = OrganizationResponseSchema.parse(await created.json()).data;

  const panel = page.getByRole("dialog", { exact: true, name: SECOND_LEAD });
  const ask = panel.getByRole("button", { exact: true, name: "Send connection request" });
  const write = panel.getByRole("button", { exact: true, name: "Send message" });

  try {
    await seedLeadsViaApi(apiRequest, id);
    const person = await joinLinkedinViaApi(apiRequest, id, SECOND_LEAD);
    const reached = async () =>
      LinkedinPersonSchema.parse(await (await apiRequest.get(person)).json());

    await test.step("connects LinkedIn from the lead", async () => {
      await openLead(page, slug, SECOND_LEAD);
      await ask.click();
      const prompt = page.getByRole("dialog", {
        exact: true,
        name: "Your LinkedIn isn't connected",
      });
      await expect(prompt).toBeVisible();
      expect(await reached()).toEqual({ requests: 0, texts: [] });
      await prompt.getByRole("link", { exact: true, name: "Connect LinkedIn" }).click();
      await connectAccount(page, slug, "LinkedIn");
    });

    await test.step("reads that LinkedIn's limit is reached, and asks with a new press", async () => {
      await openLead(page, slug, SECOND_LEAD);
      await expect(ask).toBeVisible();
      await expect(write).toHaveCount(0);
      await apiRequest.post(`${fakeUnipileOrigin}/linkedin/next/refused`);
      await ask.click();
      await expect(
        panel.getByText("LinkedIn's limit for connection requests is reached."),
      ).toBeVisible();

      await ask.click();
      await expect(panel.getByText("Request sent", { exact: true })).toBeVisible();
      await expect(panel.getByText("Ready", { exact: true })).toBeVisible();
      await expect(ask).toHaveCount(0);
      expect(await reached()).toEqual({ requests: 1, texts: [] });
    });

    await test.step("sees above the list that they accepted, and writes to them", async () => {
      const accepted = await apiRequest.post(`${person}/accept`);
      expect(accepted.ok(), "the fake should report the new connection").toBe(true);
      await page.goto(routes.organizationHome(slug));
      const line = page.getByRole("listitem").filter({ hasText: "accepted your request." });
      await expect(line).toHaveText(new RegExp(`^${SECOND_LEAD} accepted your request\\.`, "u"));
      expect(await reached(), "accepting should send nothing").toEqual({ requests: 1, texts: [] });

      await line.getByRole("button", { name: "Write to them" }).click();
      await expect(panel.getByText("Sam accepted your request", { exact: true })).toBeVisible();
      await write.click();
      await expect(panel.getByText("Sent", { exact: true })).toBeVisible();
      await expect(panel.getByText("Contacted", { exact: true })).toBeVisible();
      await expect(write).toHaveCount(0);
      await expect(panel.getByRole("textbox")).toHaveCount(0);
      expect(await reached()).toEqual({ requests: 1, texts: [DIRECT_TEXT] });
      await expect(line).toHaveCount(0);
    });

    await test.step("reads their answer in the open panel, and answers in the same chat", async () => {
      const answered = await apiRequest.post(`${person}/write`, {
        data: ANSWER,
        headers: { "Content-Type": "text/plain" },
      });
      expect(answered.ok(), "the fake should deliver the message").toBe(true);
      await expectStatus(apiRequest, id, SECOND_LEAD, "replied");
      await openLead(page, slug, SECOND_LEAD);
      await expect(panel.getByRole("heading", { name: /^Sam replied/u })).toBeVisible();
      await expect(panel.getByText(ANSWER, { exact: true })).toBeVisible();
      await expect(panel.getByText("Replied", { exact: true })).toBeVisible();

      await panel.getByRole("textbox", { exact: true, name: "Write your answer" }).fill(REPLY);
      await panel.getByRole("button", { exact: true, name: "Send reply" }).click();
      await expect(panel.getByRole("heading", { name: /^You replied/u })).toBeVisible();
      await expect(panel.getByText(REPLY, { exact: true })).toBeVisible();
      expect(await reached()).toEqual({ requests: 1, texts: [DIRECT_TEXT, REPLY] });
    });
  } finally {
    await apiRequest.delete(`/api/organizations/${id}`);
  }
});
