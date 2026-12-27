import { describe, expect, it } from "vitest";
import { profileLinksOf } from "../../src/lib/profile-links";

describe("profileLinksOf", () => {
  it("names each profile the way its network writes it, LinkedIn first", () => {
    const links = profileLinksOf(
      {
        linkedin: { url: "https://www.linkedin.com/in/u%C4%9Fur", username: "u\u011fur" },
        reddit: { url: "https://www.reddit.com/user/robin", username: "robin" },
        x: { url: "https://x.com/robin", username: "robin" },
      },
      "Robin Orbit",
    );

    expect(links.map(({ description, label }) => [label, description])).toEqual([
      ["u\u011fur", "LinkedIn: u\u011fur"],
      ["@robin", "X: @robin"],
      ["u/robin", "Reddit: u/robin"],
    ]);
    expect(links[0]?.url).toBe("https://www.linkedin.com/in/u%C4%9Fur");
  });

  it("says what a link is when no username is known, and leaves out what is missing", () => {
    const url = "https://www.linkedin.com/in/ACoAAB";

    expect(
      profileLinksOf({ linkedin: { url, username: null }, reddit: null, x: null }, "Robin"),
    ).toEqual([
      { description: "LinkedIn profile", label: "LinkedIn profile", network: "linkedin", url },
    ]);
  });

  it("does not write a username again that already stands above as the name", () => {
    const profiles = {
      linkedin: null,
      reddit: { url: "https://www.reddit.com/user/Quiet-Harbor", username: "Quiet-Harbor" },
      x: { url: "https://x.com/quietharbor", username: "quietharbor" },
    };

    expect(profileLinksOf(profiles, "quiet-harbor").map(({ label }) => label)).toEqual([
      "@quietharbor",
      "Reddit profile",
    ]);
  });
});
