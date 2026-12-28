import { GITHUB_REPOSITORY_URL } from "../constants/github.constant.js";
import type { ChangelogItem } from "./index.js";

export const freeBetaEntry: ChangelogItem = {
  id: "free-beta",
  title: "Free beta with 500 leads",
  description: "Sign up and let Huglead find up to 500 leads for you, free during the beta.",
  version: "0.1.13",
  date: "2026-12-28",
  body: `Huglead is now in free beta, so you can sign up, set up your organization and have it find up to 500 leads for you.

- Start the full search yourself on the last step of the setup.
- [Connect](/connect) your AI assistant to have it do the setup and start the search.
- See in the sidebar how many of your 500 leads Huglead has found.
- Use the 500 leads for one product, or share them between two organizations.
- Keep working with every lead after the search stops at 500.

To find more than 500 leads, [host Huglead yourself](${GITHUB_REPOSITORY_URL}) with a license key.`,
};
