import type { ChangelogItem } from "./index.js";

export const onboardingLeadPreviewEntry: ChangelogItem = {
  id: "onboarding-lead-preview",
  title: "Choose who Huglead looks for",
  description:
    "Enter your website, then check and change who Huglead should look for while you set up.",
  version: "0.1.5",
  date: "2026-12-25",
  body: `Setting up a new organization now starts from your website and lets you correct the search before it runs.

- Huglead reads your website and fills in your company profile and who buys from you.
- Change the job titles, companies, topics and competitors it should look for.
- Check the search against a few people it finds, each with the reason why.
- Reject the ones that don't fit, and the search learns from it.
- After you subscribe, the full search starts and every lead you kept gets a message.

These people come from one short search during setup, and some days it may be unavailable.`,
};
