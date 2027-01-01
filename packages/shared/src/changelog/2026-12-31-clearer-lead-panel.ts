import type { ChangelogItem } from "./index.js";

export const clearerLeadPanelEntry: ChangelogItem = {
  id: "clearer-lead-panel",
  title: "A clearer lead panel",
  description:
    "See how to reach a lead at a glance, and correct their details, location included, in one place.",
  version: "0.1.23",
  date: "2026-12-31",
  body: `Open a lead on the leads page, and the top of the panel now shows who the person is and how to reach them.

- Copy an email address or write to it from your own email app, open a profile, or look for a missing email.
- Correct the name, position, location, email, LinkedIn or X profile in one form.
- Switch between suggested messages with tabs, and see an email with its subject above the text.
- Unfold a signal to read it in place, with a link to where it came from.
- Move to the next lead or reject this one from the bottom of the panel, without scrolling.

Correcting a location doesn't change the lead's score.`,
};
