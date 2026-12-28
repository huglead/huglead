import type { ChangelogItem } from "./index.js";

export const cheaperContactSearchEntry: ChangelogItem = {
  id: "cheaper-contact-search",
  title: "A contact search that finds more",
  description:
    "Find the email of a LinkedIn, X or company lead far more often, and see which company it belongs to.",
  version: "0.1.14",
  date: "2026-12-28",
  body: `Open a LinkedIn, X or company lead and search for contact details: Huglead now finds an email far more often.

- See under each email it finds which company the address belongs to, or that it's a personal one.
- Get a founder or CEO to contact at a company, with their email when there is one, in one click.
- Reddit leads need no search: Huglead checks once, by itself, the site they call their own and the X account with the same username.
- It shows that X account only with proof that it's theirs.

Many leads still end with nothing found, and most Reddit leads can only be reached by replying on Reddit.`,
};
