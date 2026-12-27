import { prePaintFlagScript } from "./pre-paint-flag";
import { storageKeys } from "./storage-keys";

export const SIDEBAR_COLLAPSED_ATTRIBUTE = "data-sidebar-collapsed";

export const sidebarCollapsedScript = prePaintFlagScript(
  storageKeys.sidebarCollapsed,
  SIDEBAR_COLLAPSED_ATTRIBUTE,
);
