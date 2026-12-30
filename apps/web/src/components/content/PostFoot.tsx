"use client";

import {
  ArrowUpRightIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ClockIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import type { ContentVersionDto } from "@huglead/shared/dtos";
import {
  Button,
  Chip,
  cn,
  type MenuOption,
  OptionsMenu,
  type OptionsMenuProps,
  Text,
} from "@huglead/ui";
import type { ReactNode } from "react";
import { useFormatNow } from "../../hooks/useNowTick";
import { CONTENT_NETWORK_NAMES } from "../../lib/content-accounts";
import { dayAndTimeWithin } from "../../lib/content-calendar";
import type { PostOutcome } from "../../lib/content-sending";
import { LoadingRing } from "../LoadingRing";
import { POST_OUTCOME_LABELS } from "./post-labels.constant";
import { FOOT_BUTTONS_CLASS, FOOT_MAIN_CLASS, POST_FOOT_CLASS } from "./post-layout.constant";

interface OutcomeChipProps {
  className: string;
  outcome: PostOutcome;
}

interface FootProps {
  children?: ReactNode;
  outcome: PostOutcome;
  status: ReactNode;
  time?: ReactNode;
}

interface MoreOptionsProps extends Pick<
  OptionsMenuProps,
  "focusAfterPick" | "onOpenChange" | "options"
> {
  isMainQuiet?: boolean;
}

interface SentFootProps {
  isStarting: boolean;
  mayTryAgain: boolean;
  onDiscard: (() => void) | null;
  onTryAgain: () => void;
  outcome: PostOutcome;
  postedAt: string;
  version: ContentVersionDto | undefined;
}

export function OutcomeChip({ className, outcome }: Readonly<OutcomeChipProps>) {
  const { color, label } = POST_OUTCOME_LABELS[outcome];

  return (
    <Chip className={className} color={color}>
      {label}
    </Chip>
  );
}

export function Foot({ children, outcome, status, time }: Readonly<FootProps>) {
  return (
    <footer className={cn(POST_FOOT_CLASS, "flex-wrap gap-y-2.5")}>
      <div className="mr-auto flex min-h-9 items-center">
        <Text className="inline-flex items-center gap-1.75 text-fg-muted" role="status">
          {status}
        </Text>
        {time}
      </div>
      <OutcomeChip className="lg:hidden" outcome={outcome} />
      {children}
    </footer>
  );
}

export function MoreOptions({
  focusAfterPick,
  isMainQuiet = false,
  onOpenChange,
  options,
}: Readonly<MoreOptionsProps>) {
  return (
    <OptionsMenu
      aria-label="More options"
      focusAfterPick={focusAfterPick}
      onOpenChange={onOpenChange}
      options={options}
      trigger={
        <Button
          className={cn(
            "w-9 rounded-l-none px-0 max-sm:h-11 max-sm:w-12",
            isMainQuiet ? "" : "ml-px",
          )}
          color={isMainQuiet ? "neutral" : "primary"}
          variant={isMainQuiet ? "outline" : "solid"}
        >
          <ChevronDownIcon />
        </Button>
      }
    />
  );
}

export function discardOption(onDiscard: () => void): MenuOption {
  return { icon: <TrashIcon />, isDanger: true, label: "Discard", onPick: onDiscard };
}

function SentStatus({ postedAt, version }: Readonly<Pick<SentFootProps, "postedAt" | "version">>) {
  const at = dayAndTimeWithin(new Date(postedAt), new Date(useFormatNow()));

  if (version?.state === "posted") {
    return (
      <>
        <CheckCircleIcon aria-hidden="true" className="size-4.5 text-success" />
        Posted {at}
      </>
    );
  }

  if (version?.state === "unsure") {
    return (
      <>
        <ClockIcon aria-hidden="true" className="size-4.5" />
        Tried {at}
      </>
    );
  }

  if (version === undefined || version.state === "sending") {
    return (
      <>
        <LoadingRing size="xs" />
        Posting
      </>
    );
  }

  return null;
}

export function SentFoot({
  isStarting,
  mayTryAgain,
  onDiscard,
  onTryAgain,
  outcome,
  postedAt,
  version,
}: Readonly<SentFootProps>) {
  return (
    <Foot outcome={outcome} status={<SentStatus postedAt={postedAt} version={version} />}>
      {version?.state === "posted" && version.postUrl !== null ? (
        <Button
          className="max-sm:h-11 max-sm:basis-full"
          color="neutral"
          href={version.postUrl}
          rel="noopener noreferrer"
          target="_blank"
          variant="outline"
        >
          See it on {CONTENT_NETWORK_NAMES[version.network]}
          <ArrowUpRightIcon aria-hidden="true" />
        </Button>
      ) : null}
      {version?.state === "not_sent" ? (
        <div className={FOOT_BUTTONS_CLASS}>
          <Button
            className={cn(FOOT_MAIN_CLASS, onDiscard === null ? "rounded-control" : "")}
            disabled={!mayTryAgain}
            onClick={onTryAgain}
            status={isStarting ? "pending" : "idle"}
          >
            Try again
          </Button>
          {onDiscard === null ? null : <MoreOptions options={[discardOption(onDiscard)]} />}
        </div>
      ) : null}
    </Foot>
  );
}
