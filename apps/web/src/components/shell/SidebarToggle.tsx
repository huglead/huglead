"use client";

import { ActionHint, ButtonIcon, SidebarIcon } from "@huglead/ui";
import { useAppFrame } from "./AppFrameContext";
import { APP_SIDEBAR_ID } from "./AppSidebar";

export function SidebarToggle() {
  const { attachTrigger, expanded, toggle, toggleShortcut } = useAppFrame();

  return (
    <ActionHint className="shrink-0" hint="Toggle sidebar" shortcut={toggleShortcut}>
      <ButtonIcon
        aria-controls={APP_SIDEBAR_ID}
        aria-expanded={expanded}
        aria-label="Toggle sidebar"
        className="size-10 lg:size-9"
        onClick={toggle}
        ref={attachTrigger}
        size="md"
        variant="sky"
      >
        <SidebarIcon />
      </ButtonIcon>
    </ActionHint>
  );
}
