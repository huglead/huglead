import type { ChangelogItem } from "./index.js";

export const throwawayRedditAccountsEntry: ChangelogItem = {
  id: "throwaway-reddit-accounts",
  title: "Fewer leads from throwaway accounts",
  description:
    "Spend your time on real people: leads from throwaway and suspended Reddit accounts are now hidden.",
  version: "0.1.25",
  date: "2027-01-02",
  body: `Huglead now checks the account behind each new Reddit lead and moves throwaway and suspended ones to your hidden leads.

- A throwaway had less than 10 karma and was at most 30 days old when it posted.
- Somebody who posts again once their account is older comes back to your list.
- When Reddit doesn't show an account's karma or age, the lead stays.
- Leads you already contacted stay too.

There is nothing to set up. Leads already in your list are checked the next time Huglead reads their account.`,
};
