import { e2e, httpStatus, routes } from "@huglead/shared/constants";
import { LeadInSequenceResponseSchema, OrganizationResponseSchema } from "@huglead/shared/dtos";
import type { RunLeadStepE2eBody, SeedSequenceE2eBody } from "@huglead/shared/validators";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { expectInCampaign } from "./support/campaigns";
import {
  acceptInvitation,
  connectViaApi,
  joinLinkedinViaApi,
  reachedOnLinkedin,
  writeOnLinkedin,
} from "./support/fake-unipile";
import { leadsOf } from "./support/leads-page";
import { campaignsOf, seedProductViaApi } from "./support/organization-product";
import { expectHydrated } from "./support/react-hydration";
import { uniqueSlug } from "./support/unique";

const CAMPAIGN = "Dental clinics";
const LEAD = "Dana Whitlock";
const OTHER_LEAD = "Emil Osei";
const FIRST_TEXT = "Hi Dana, how do you keep the phone and the website in step?";
const CHANGED_TEXT = "Hi Dana, how often does a double booking happen?";
const ANSWER = "Every week. Show me.";

interface Journey {
  apiRequest: APIRequestContext;
  campaignId: string;
  organizationId: string;
}

async function seed(
  { apiRequest, organizationId }: Pick<Journey, "apiRequest" | "organizationId">,
  segment: "sequence-leads" | "sequence-step",
  data: RunLeadStepE2eBody | SeedSequenceE2eBody,
): Promise<void> {
  const res = await apiRequest.put(`/api/e2e/organizations/${organizationId}/${segment}`, {
    data,
    headers: { [e2e.ORGANIZATION_FIXTURE_ACCESS_HEADER]: e2e.ORGANIZATION_FIXTURE_ACCESS_VALUE },
  });

  expect(res.ok(), `seeding ${segment} failed: ${await res.text()}`).toBe(true);
}

async function seededLead(
  { apiRequest, organizationId }: Journey,
  leadName: string,
): Promise<{ id: string; person: string }> {
  const lead = (await leadsOf(apiRequest, organizationId)).find(({ name }) => name === leadName);

  if (lead === undefined) {
    throw new Error(`There is no lead ${leadName}`);
  }

  return { id: lead.id, person: await joinLinkedinViaApi(apiRequest, organizationId, lead) };
}

async function expectNextStep(
  { apiRequest, campaignId, organizationId }: Journey,
  leadId: string,
  step: string | null,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const answer = await apiRequest.get(
          `/api/organizations/${organizationId}/campaigns/${campaignId}/sequence/leads/${leadId}`,
        );
        const { turn } = LeadInSequenceResponseSchema.parse(await answer.json()).data;

        return turn?.type ?? null;
      },
      { message: `the lead should come to ${String(step)}` },
    )
    .toBe(step);
}

function button(scope: Locator | Page, name: string): Locator {
  return scope.getByRole("button", { exact: true, name });
}

test("an owner picks a sequence, starts it, edits it while it runs, follows a lead to their reply and stops another", async ({
  apiRequest,
  page,
}) => {
  const slug = uniqueSlug("sequence");
  const created = await apiRequest.post("/api/organizations", {
    data: { name: "Sequence Organization", slug },
  });
  expect(created.status(), "the organization should be created").toBe(httpStatus.CREATED);
  const { id: organizationId } = OrganizationResponseSchema.parse(await created.json()).data;

  const main = page.getByRole("main");
  const text = main.getByRole("textbox", { exact: true, name: "Your text" });
  const press = async (name: string) => {
    const target = button(main, name);
    await expectHydrated(target, name);
    await target.click();
  };
  const openAgain = async (name: string) => {
    await page.reload();
    await press(name);
  };

  try {
    await seedProductViaApi(apiRequest, organizationId, "finished");
    await connectViaApi(apiRequest, organizationId, "linkedin");
    await connectViaApi(apiRequest, organizationId, "email");

    await test.step("creates a campaign, and picks Warm intro", async () => {
      await page.goto(routes.organizationCampaigns(slug));
      await expect(main.getByText("Draft", { exact: true })).toBeVisible();
      await press("New campaign");
      const dialog = page.getByRole("dialog", { exact: true, name: "New campaign" });
      await dialog.getByLabel("Name", { exact: true }).fill(CAMPAIGN);
      await dialog.getByLabel("Who is it for?", { exact: true }).fill("Small dental clinics");
      await button(dialog, "Create campaign").click();
      await expect(main.getByRole("radio", { name: "Warm intro" })).toBeChecked();
      await button(main, "Continue").click();
      await expectInCampaign(page, CAMPAIGN);
    });

    const campaigns = await campaignsOf(apiRequest, organizationId);
    const campaignId = campaigns.find(({ name }) => name === CAMPAIGN)?.id ?? "";
    const journey: Journey = { apiRequest, campaignId, organizationId };
    await seed(journey, "sequence-leads", { campaignId });
    const lead = await seededLead(journey, LEAD);
    await seededLead(journey, OTHER_LEAD);
    const runNextStep = async () => seed(journey, "sequence-step", { leadId: lead.id });

    await test.step("writes the message in their own words, takes that back, and brings it again", async () => {
      await press("Message");
      await main.getByRole("radio", { exact: true, name: "My own text" }).click();
      await text.fill(FIRST_TEXT);
      await button(main, "Undo").click();
      await expect(text).not.toHaveValue(FIRST_TEXT);
      await button(main, "Redo").click();
      await expect(text).toHaveValue(FIRST_TEXT);
    });

    await test.step("checks it, and starts", async () => {
      await button(main, "Check and start").click();
      await button(
        page.getByRole("dialog", { exact: true, name: "Ready to start?" }),
        "Start",
      ).click();
      await expect(main.getByText("Running", { exact: true })).toBeVisible();
    });

    await test.step("sees on which step a lead is, whom it invites", async () => {
      await expectNextStep(journey, lead.id, "like");
      await openAgain("Like a post, 1 on this step");
      const people = main.getByRole("complementary", { exact: true, name: "Like a post" });
      await expect(people.getByRole("link", { exact: true, name: LEAD })).toBeVisible();

      await runNextStep();
      await runNextStep();
      expect(await reachedOnLinkedin(apiRequest, lead.person)).toEqual({ requests: 1, texts: [] });
    });

    await test.step("edits the message while it runs, and the lead who accepts gets the new one", async () => {
      await acceptInvitation(apiRequest, lead.person);
      await expectNextStep(journey, lead.id, "message");
      await openAgain("Edit steps");
      await expect(main.getByText("Editing", { exact: true })).toBeVisible();
      await press("Message");
      await expect(text).toHaveValue(FIRST_TEXT);
      await text.fill(CHANGED_TEXT);
      await button(
        main.getByRole("complementary", { exact: true, name: "Message" }),
        "Done",
      ).click();
      await button(main, "Done").click();
      await expect(main.getByText("Running", { exact: true })).toBeVisible();

      await runNextStep();
      expect(await reachedOnLinkedin(apiRequest, lead.person)).toEqual({
        requests: 1,
        texts: [CHANGED_TEXT],
      });
    });

    await test.step("finds them under Replied once they answer", async () => {
      await writeOnLinkedin(apiRequest, lead.person, ANSWER);
      await expectNextStep(journey, lead.id, null);
      await openAgain("1 finished");
      const finished = main.getByRole("complementary", { exact: true, name: "Finished" });
      await expect(finished.getByRole("heading", { level: 3, name: /^Replied/u })).toBeVisible();
      await finished.getByRole("link", { exact: true, name: LEAD }).click();
      const history = main.getByRole("complementary", { exact: true, name: LEAD });
      await expect(history.getByText(CHANGED_TEXT, { exact: true })).toBeVisible();
      await expect(history.getByText(ANSWER, { exact: true })).toBeVisible();
    });

    await test.step("stops another lead, and takes that back", async () => {
      await main.getByRole("button", { name: /everybody who came in$/u }).click();
      await main.getByRole("link", { exact: true, name: OTHER_LEAD }).click();
      const other = main.getByRole("complementary", { exact: true, name: OTHER_LEAD });
      const stop = button(other, "Stop for this lead");
      await stop.click();
      await expect(other.getByText("Stopped", { exact: true }).first()).toBeVisible();
      await expect(stop).toHaveCount(0);
      await button(page, "Undo").click();
      await expect(stop).toBeVisible();
    });
  } finally {
    await apiRequest.delete(`/api/organizations/${organizationId}`);
  }
});
