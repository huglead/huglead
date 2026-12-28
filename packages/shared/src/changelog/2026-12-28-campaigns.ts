import type { ChangelogItem } from "./index.js";

export const campaignsEntry: ChangelogItem = {
  id: "campaigns",
  title: "Campaigns for each kind of customer",
  description:
    "Look for several kinds of customers at once, each with its own search, scoring and leads.",
  version: "0.1.15",
  date: "2026-12-28",
  body: `If you sell to more than one kind of customer, you can now give each its own campaign on the new Campaigns page.

- Type a name and who the campaign is for, and Huglead suggests the targeting and keywords.
- Set the targeting, signals, keywords and goal of each campaign, while all share your company profile and competitors.
- See on the leads page which campaign a lead belongs to, or show the leads of one campaign only.
- Pause a campaign to stop its search, and keep working with its leads.
- [Connect](/connect) your AI assistant to have it create, change and pause campaigns.

Two campaigns can be active at a time, unless you host Huglead yourself with a license key.`,
};
