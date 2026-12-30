import type { ChangelogItem } from "./index.js";

export const competitorEmployeesEntry: ChangelogItem = {
  id: "competitor-employees",
  title: "Leads from competitor employees' posts",
  description:
    "Get leads from people who comment on or react to LinkedIn posts by your competitors' employees.",
  version: "0.1.20",
  date: "2026-12-30",
  body: `For each competitor with a LinkedIn page, Huglead now also reads posts by the people who work there and looks for leads among those who comment or react.

- It picks up to 10 people for each competitor, the ones who post the most.
- It skips posts that have nothing to do with what you sell.
- Each of these leads names the author and quotes the comment or post.
- People who work for a competitor no longer become leads when Huglead can tell where they work.
- The ones already in your list move to your hidden leads, unless you contacted them.

You don't need to change anything: the competitors you already follow are included.`,
};
