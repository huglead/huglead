import { GITHUB_REPOSITORY_URL } from "../constants/github.constant.js";
import type { ChangelogItem } from "./index.js";

export const freeBetaEntry: ChangelogItem = {
  id: "free-beta",
  title: "Free beta with 500 people checked",
  description: "Sign up and let Huglead check up to 500 people for you, free during the beta.",
  version: "0.1.13",
  date: "2026-12-28",
  body: `Huglead is now in free beta, so you can sign up, set up your organization and have it check up to 500 people for you.

- Start the full search yourself on the last step of the setup.
- [Connect](/connect) your AI assistant to have it do the setup and start the search.
- See in the sidebar how many people Huglead has checked; only the ones who fit become leads.
- Use the 500 for one product, or share them between two organizations.
- Keep working with every lead after the search stops at 500 people checked.

To have more than 500 people checked, [host Huglead yourself](${GITHUB_REPOSITORY_URL}) with a license key.`,
};
