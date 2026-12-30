import { describe, expect, it } from "vitest";
import { isContentReturn, readContentReturn } from "../../src/lib/content-return";

const STORY_ID = "5e0f1c1a-3f0e-4b7f-9a55-0a4c5f8d1b01";

function returned(query: string) {
  return readContentReturn(new URLSearchParams(query));
}

describe("readContentReturn", () => {
  it.each(["", "story=1", "platform=LINKEDIN"])(
    "reads nothing from the address of an ordinary visit: %s",
    (query) => {
      expect(returned(query)).toBeNull();
    },
  );

  it.each([
    ["LINKEDIN", "linkedin"],
    ["TWITTER", "x"],
    ["INSTAGRAM", "instagram"],
    ["Call this number", null],
  ])("reads the login to confirm on %s", (platform, network) => {
    const query = new URLSearchParams({
      accountId: "acc_1",
      platform,
      state: "s_1",
      status: "connected",
    });

    expect(returned(query.toString())).toEqual({
      confirmation: { accountId: "acc_1", state: "s_1" },
      network,
      storyId: null,
    });
  });

  it.each([
    [STORY_ID, STORY_ID],
    ["", null],
    ["1", null],
    [`${STORY_ID}&post=1`, STORY_ID],
    ["javascript:alert(1)", null],
  ])("reads the story to go on with from story=%s", (story, storyId) => {
    expect(returned(`status=connected&accountId=acc_1&state=s_1&story=${story}`)?.storyId).toBe(
      storyId,
    );
  });

  it.each([
    "status=error&error=cancelled&state=s_1",
    "status=error&state=s_1&accountId=acc_1",
    "status=connected&state=s_1",
    "status=connected&accountId=acc_1",
    "state=s_1&accountId=acc_1",
    "status=connected&state=&accountId=",
  ])("confirms nothing after a login that didn't work: %s", (query) => {
    expect(returned(query)).toEqual({ confirmation: null, network: null, storyId: null });
  });
});

describe("isContentReturn", () => {
  it.each([
    ["/acme/free-content", "?status=connected&accountId=acc_1&state=s_1", true],
    ["/acme/free-content", "?status=error&error=cancelled", true],
    ["/acme/free-content", "", false],
    ["/acme/free-content", "?story=1", false],
    ["/acme/settings/sending", "?account_id=acc_1&state=s_1", false],
    ["/acme", "?status=new", false],
    ["/", "?state=s_1", false],
  ])("knows whether %s%s is one: %s", (pathname, search, expected) => {
    expect(isContentReturn({ pathname, search })).toBe(expected);
  });
});
