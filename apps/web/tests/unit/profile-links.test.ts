import { describe, expect, it } from "vitest";
import { profileLinksOf } from "../../src/lib/profile-links";

describe("profileLinksOf", () => {
  it("names whose profile each one is, LinkedIn first", () => {
    const profiles = {
      linkedin: { url: "https://www.linkedin.com/in/robin", username: "robin" },
      reddit: { url: "https://www.reddit.com/user/robin", username: "robin" },
      x: { url: "https://x.com/robin", username: null },
    };

    expect(profileLinksOf(profiles, "Robin Orbit")).toEqual([
      {
        label: "Robin Orbit on LinkedIn",
        network: "linkedin",
        url: "https://www.linkedin.com/in/robin",
      },
      { label: "Robin Orbit on X", network: "x", url: "https://x.com/robin" },
      {
        label: "Robin Orbit on Reddit",
        network: "reddit",
        url: "https://www.reddit.com/user/robin",
      },
    ]);
  });

  it("leaves out what is missing", () => {
    expect(profileLinksOf({ linkedin: null, reddit: null, x: null }, "Robin")).toEqual([]);
  });
});
