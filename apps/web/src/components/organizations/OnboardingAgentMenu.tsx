"use client";

import { ChevronDownIcon, ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import { Button, cn, MenuItem, MenuPanel, Text } from "@huglead/ui";
import { useEffect, useId, useState } from "react";
import { MENU_ASSISTANTS } from "../../content/connect-assistants";
import { connectMenuMessages, useConnectMenu } from "../../hooks/useConnectMenu";
import type { OnboardingStart } from "../../hooks/useOnboardingStart";
import { useOrganizations } from "../../hooks/useOrganizations";
import { setupPrompt } from "../../lib/setup-prompt";
import { AssistantLogo, AssistantLogoStack } from "../AssistantLogo";
import { LoadingRing } from "../LoadingRing";

const LABEL = "Let your AI agent do it";

interface OnboardingAgentMenuProps {
  organizationId: string | null;
  start: OnboardingStart;
}

export function OnboardingAgentMenu({ organizationId, start }: Readonly<OnboardingAgentMenuProps>) {
  const { endHandOver, handedOver, handOver, pending } = start;
  const { data: organizations = [] } = useOrganizations();
  const organization = organizations.find(({ id }) => id === organizationId);
  const prompt = setupPrompt(organizations.length > 1 ? organization : undefined);
  const isCreated = organizationId !== null;
  const [opensWithPage] = useState(isCreated && handedOver);
  const {
    buttonRef,
    close,
    containerRef,
    copy,
    focusRow,
    handleButtonKeyDown,
    handleMenuKeyDown,
    open,
    outcome,
    panelRef,
    side,
    textRef,
    toggle,
  } = useConnectMenu<HTMLButtonElement>({
    initiallyOpen: opensWithPage,
    onOpen: () => {
      if (!isCreated) {
        handOver(close);
      }
    },
    // Upwards it would cover the headline and the website field.
    opensUpwards: false,
  });
  const menuId = useId();
  const helpId = useId();

  // Handing over keeps the menu open only while the page moves to the created organization.
  useEffect(() => {
    if (isCreated || !open) {
      endHandOver();
    }
  }, [endHandOver, isCreated, open]);

  return (
    <div className="relative mt-1 sm:mx-auto" ref={containerRef}>
      <Button
        aria-controls={menuId}
        aria-expanded={open}
        aria-haspopup="menu"
        className="group w-full max-[24rem]:gap-1.5 max-[24rem]:px-2 max-[24rem]:text-sm/5"
        color="neutral"
        data-popup-open={open ? "" : undefined}
        disabled={pending && !open}
        onClick={toggle}
        onKeyDown={handleButtonKeyDown}
        ref={buttonRef}
        size="lg"
        variant="outline"
      >
        <AssistantLogoStack className="max-[24rem]:*:size-5" />
        {LABEL}
        <ChevronDownIcon
          className={cn(
            "text-sidebar-icon transition-transform duration-150 ease-quick",
            "group-aria-expanded:rotate-180 max-[22rem]:hidden",
          )}
        />
      </Button>

      <MenuPanel
        className={cn(
          "inset-x-0 scroll-mb-4",
          side === "bottom" ? "top-full mt-2" : "bottom-full mb-2",
          opensWithPage && open ? "animate-none!" : null,
        )}
        open={open}
        ref={panelRef}
        side={side}
      >
        <div
          aria-describedby={helpId}
          aria-label={LABEL}
          className="flex flex-col gap-px"
          id={menuId}
          onKeyDown={handleMenuKeyDown}
          role="menu"
        >
          {MENU_ASSISTANTS.map(({ id, name }) => (
            <MenuItem
              href={`${routes.connect}#${id}`}
              key={id}
              onMouseEnter={focusRow}
              role="menuitem"
              tabIndex={-1}
              target="_blank"
            >
              <AssistantLogo className="size-4.5" id={id} />
              <span className="flex-1">{name}</span>
              <span className="font-medium text-accent">Connect</span>
            </MenuItem>
          ))}

          <div className="my-1.25 h-px shrink-0 bg-border" role="none" />

          <MenuItem
            aria-disabled={!isCreated}
            className="bg-accent-wash font-medium hover:bg-accent-tint focus-visible:bg-accent-tint"
            onClick={() => {
              if (isCreated) {
                void copy(prompt);
              }
            }}
            onMouseEnter={focusRow}
            role="menuitem"
            tabIndex={-1}
          >
            {isCreated ? <ClipboardDocumentIcon /> : <LoadingRing size="sm" />}
            {outcome === "copied" ? connectMenuMessages.copied : "Copy setup prompt"}
          </MenuItem>
        </div>

        <Text className="px-2.5 pt-2 pb-1.5 text-dense/4.5 text-pretty text-fg-muted" id={helpId}>
          Connect your app, then paste the prompt. You pay here at the end.
        </Text>

        {isCreated ? (
          <div
            aria-hidden={outcome !== "refused"}
            className={cn(outcome === "refused" ? "px-2.5 pb-2" : "sr-only")}
          >
            <Text className="text-dense/4.5 text-fg-soft">{connectMenuMessages.refused}</Text>
            <div
              className={cn(
                "mt-2 rounded-control bg-bg-elevated px-3 py-2.5 text-dense/5 wrap-anywhere text-fg",
                "inset-ring inset-ring-border-strong",
              )}
              ref={textRef}
            >
              {prompt}
            </div>
          </div>
        ) : null}
      </MenuPanel>

      <span className="sr-only" role="status">
        {connectMenuMessages[outcome]}
      </span>
    </div>
  );
}
