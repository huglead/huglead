import type { ChangelogItem } from "./index.js";

export const darkThemeEntry: ChangelogItem = {
  id: "dark-theme",
  title: "Dark theme",
  description: "Use Huglead in dark or light, or let it follow your device.",
  version: "0.1.12",
  date: "2026-12-27",
  body: `You can now use Huglead in dark, and pick the theme in the account menu at the bottom of the sidebar.

- Huglead starts on System, so it is dark whenever your device is set to dark.
- Pick Light or Dark to keep one theme, whatever your device is set to.
- Your choice applies to every page except the home page, which always follows your device.
- The checkout form stays light in both themes.

Your choice is saved in the browser you use, not in your account, so pick it again on your other devices.`,
};
