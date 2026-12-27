import type { ChangelogItem } from "./index.js";

export const leadsPageUpgradeEntry: ChangelogItem = {
  id: "leads-page-upgrade",
  title: "Your leads at a glance",
  description:
    "Search, filter and sort your leads, change a status from the list, and look for contact details.",
  version: "0.1.10",
  date: "2026-12-27",
  body: `The leads page now shows who each person is in one row, and helps you find the one to contact next.

- Search by name, position or company, filter by status, AI score or source, and sort by any column.
- Change a lead's status in the list, or move it back to an earlier one.
- Open a lead to have its message written, and go to the next one with the arrows.
- Look for a person's email, LinkedIn and X with one click, or type in what you know.

For someone found on Reddit, first add their LinkedIn profile, or their full name and company.`,
};
