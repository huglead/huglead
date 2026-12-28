import { errors, httpStatus } from "@huglead/shared/constants";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import { onboardingRefusalOf, websiteIssueHelp, websiteIssueOf } from "../../src/lib/website-issue";
import { restartInStage } from "../support/launch-stage";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_APP_URL: "https://huglead.com" },
}));

describe("onboardingRefusalOf", () => {
  it.each([
    [errors.ORGANIZATION_LIMIT_REACHED, "organization_limit"],
    [errors.WEBSITE_NOT_FOUND, "not_found"],
    [errors.WEBSITE_NOT_PUBLIC, "not_public"],
    [errors.CONFLICT, null],
  ])("reads %s as %s", (message, refusal) => {
    expect(onboardingRefusalOf(new ApiError(message, httpStatus.BAD_REQUEST))).toBe(refusal);
  });

  it("knows no refusal in an error that is not the api's", () => {
    expect(onboardingRefusalOf(new Error(errors.WEBSITE_NOT_FOUND))).toBeNull();
  });
});

describe("websiteIssueHelp", () => {
  it("offers the form for every issue but the ones no form can solve", () => {
    const withoutForm = Object.entries(websiteIssueHelp).flatMap(([issue, { offers }]) =>
      offers === "form" ? [] : [[issue, offers]],
    );

    expect(withoutForm).toEqual([
      ["lead_limit_reached", "nothing"],
      ["organization_limit", "organizations"],
    ]);
  });

  it.each([
    ["beta", "You can have two organizations during the beta."],
    ["paid", "Finish setting up the ones you haven't paid for"],
  ] as const)(
    "says how to make room for another organization in the %s stage",
    async (stage, text) => {
      restartInStage(stage);
      const { websiteIssueHelp: help } = await import("../../src/lib/website-issue");

      expect(help.organization_limit.message).toContain(text);
      expect(help.organization_limit.message).toContain("delete one of them in its settings.");
    },
  );

  it("never carries a website that is not public into the form", () => {
    expect(websiteIssueHelp.not_public.keepsWebsite).toBe(false);
  });
});

describe("websiteIssueOf", () => {
  const unread = productFixture({ status: "needs_description", website: "https://acme.example" });

  it("says that a website gave no profile, also to someone who comes back later", () => {
    expect(websiteIssueOf(null, unread)).toBe("unread");
  });

  it("puts the answer to the last request first", () => {
    expect(websiteIssueOf("limit_reached", unread)).toBe("limit_reached");
  });

  it.each([
    ["there is no product", null],
    ["the website is being analyzed", { ...unread, status: "building" as const }],
    ["the company was described", { ...unread, description: "Reminds late payers" }],
    ["there is no website", { ...unread, website: null }],
  ])("sees no issue while %s", (_situation, product) => {
    expect(websiteIssueOf(null, product)).toBeNull();
  });
});
