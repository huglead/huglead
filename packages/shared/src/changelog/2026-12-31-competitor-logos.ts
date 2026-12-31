import type { ChangelogItem } from "./index.js";

export const competitorLogosEntry: ChangelogItem = {
  id: "competitor-logos",
  title: "Competitor logos",
  description: "See logos for more of your competitors, during setup and on the Competitors page.",
  version: "0.1.21",
  date: "2026-12-31",
  body: `You can now recognize more of your competitors by their logo, while you set up Huglead and later on the Competitors page.

- The logo comes from the competitor's X account, LinkedIn page or website.
- When an owner or admin opens the list, Huglead looks for the missing logos.
- Competitors you added earlier are included.

If Huglead finds no logo and shows a letter instead, adding the competitor's X account, LinkedIn page or website can help.`,
};
