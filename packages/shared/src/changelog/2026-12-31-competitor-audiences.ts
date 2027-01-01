import type { ChangelogItem } from "./index.js";

export const competitorAudiencesEntry: ChangelogItem = {
  id: "competitor-audiences",
  title: "Better leads from competitors' audiences",
  description:
    "Get fewer, better-matched leads from the people who engage with your competitors on LinkedIn and X.",
  version: "0.1.22",
  date: "2026-12-31",
  body: `On the leads page, you now get people from your competitors' audiences only when they show a need or closely match your targeting.

- Huglead reads LinkedIn posts about a competitor's product, its price, a comparison or a problem it solves, and skips greetings, giveaways and brand campaigns.
- A comment counts by what it says, so kind words alone make no lead.
- A follow on X needs the right job plus at least two more matches, such as industry or location.
- A like needs the same match plus a second action, such as a like on another post, and the lead shows both.

The leads you already have stay in your list.`,
};
