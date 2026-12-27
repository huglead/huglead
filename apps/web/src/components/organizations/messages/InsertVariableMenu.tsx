"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { templateVariables, type TemplateVariable } from "@huglead/shared/constants";
import type { MessageStyleDto } from "@huglead/shared/dtos";
import { Button, cn, MenuItem, MenuPanel, useDismissable } from "@huglead/ui";
import { useCallback, useRef, useState } from "react";
import { knownShare } from "../../../lib/message-style";
import { templateVariableLabels } from "../../../lib/template-labels";

interface InsertVariableMenuProps {
  onInsert: (variable: TemplateVariable) => void;
  style: Pick<MessageStyleDto, "checkedLeads" | "knownFor" | "senderName">;
}

export function InsertVariableMenu({
  onInsert,
  style: { checkedLeads, knownFor, senderName },
}: Readonly<InsertVariableMenuProps>) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    // The menu goes with its items, and would take the focus out of the template with it.
    if (panelRef.current?.contains(document.activeElement) === true) {
      buttonRef.current?.focus();
    }

    setOpen(false);
  }, []);

  useDismissable(open, close, panelRef);

  const hintOf = (variable: TemplateVariable): string | null => {
    if (variable === "sender_name") {
      return senderName ?? "Not set";
    }

    return checkedLeads === 0 ? null : `known for ${knownShare(knownFor[variable], checkedLeads)}`;
  };

  return (
    <div className="relative">
      <Button
        aria-expanded={open}
        color="neutral"
        onClick={() => setOpen((isOpen) => !isOpen)}
        ref={buttonRef}
        size="sm"
        variant="outline"
      >
        <PlusIcon aria-hidden="true" />
        Insert variable
      </Button>

      <MenuPanel
        className={cn("top-full left-0 mt-1 w-72 max-w-[calc(100vw-4rem)] origin-top-left")}
        open={open}
        ref={panelRef}
      >
        {templateVariables.map((variable) => (
          <MenuItem
            key={variable}
            onClick={() => {
              close();
              onInsert(variable);
            }}
          >
            <span className="shrink-0">{templateVariableLabels[variable]}</span>
            <span className="ml-auto min-w-0 truncate text-dense text-fg-muted">
              {hintOf(variable)}
            </span>
          </MenuItem>
        ))}
      </MenuPanel>
    </div>
  );
}
