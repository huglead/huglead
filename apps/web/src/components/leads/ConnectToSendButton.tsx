"use client";

import { ChevronRightIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import type { MessageChannel } from "@huglead/shared/dtos";
import { Button, CloseButton, Popover, Text } from "@huglead/ui";
import { useRef, useState } from "react";
import { sendingAccountKinds } from "../../lib/lead-sending";
import { connectPrompts, type SendingPress } from "../../lib/sending-lines";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { sendButtonFaces } from "./send-button-faces";

interface ConnectToSendButtonProps {
  channel: MessageChannel;
}

const FIRST_PRESSES: Readonly<Record<MessageChannel, SendingPress>> = {
  direct: "request",
  email: "email",
  reply: "reply",
};

const CONTROLS = "a, button, input, select, textarea";

export function ConnectToSendButton({ channel }: Readonly<ConnectToSendButtonProps>) {
  const { slug } = useActiveOrganization();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const linkRef = useRef<HTMLAnchorElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const { icon: Icon, label } = sendButtonFaces[FIRST_PRESSES[channel]];
  const { action, text, title } = connectPrompts[sendingAccountKinds[channel]];

  function changeOpen(next: boolean) {
    setIsOpen(next);

    // A click on plain text focuses the tab panel or drawer around it, and the
    // popover only returns focus that is still inside it.
    if (!next && document.activeElement?.matches(CONTROLS) === false) {
      buttonRef.current?.focus({ preventScroll: true });
    }
  }

  return (
    <Popover
      align="start"
      aria-label={title}
      className="w-72"
      initialFocus={linkRef}
      onOpenChange={changeOpen}
      open={isOpen}
      trigger={
        <Button ref={buttonRef}>
          <Icon aria-hidden="true" />
          {label}
        </Button>
      }
    >
      <div className="flex items-start gap-3">
        <Text className="min-w-0 flex-1 font-semibold">{title}</Text>
        <CloseButton className="-mt-1 -mr-1.5" onClick={() => setIsOpen(false)} />
      </div>
      <Text className="mt-1 mb-3 text-fg-soft">{text}</Text>
      <Button href={routes.organizationSending(slug)} ref={linkRef} variant="link">
        {action}
        <ChevronRightIcon aria-hidden="true" />
      </Button>
    </Popover>
  );
}
