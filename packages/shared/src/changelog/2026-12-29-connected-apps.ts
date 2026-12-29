import type { ChangelogItem } from "./index.js";

export const connectedAppsEntry: ChangelogItem = {
  id: "connected-apps",
  title: "Connected apps",
  description:
    "See which apps can use your Huglead account, and disconnect any of them right away.",
  version: "0.1.18",
  date: "2026-12-29",
  body: `The new MCP page, below Members in the sidebar, lists every app you connected to Huglead, such as Claude or ChatGPT, and lets you disconnect each one.

- See when you connected each app.
- Disconnect an app you no longer use, and it loses access right away while your other apps keep working.
- Find the same list in all your organizations, because a connected app can use every one of them.
- [Connect](/connect) another app with the setup steps on the same page.

You only see your own apps, so everyone in your organization disconnects theirs.`,
};
