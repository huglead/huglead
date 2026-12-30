"use client";

import {
  ArrowUpRightIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ClockIcon,
  PaperAirplaneIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import type { ContentVersionDto } from "@huglead/shared/dtos";
import { Button, Chip, cn, OptionsMenu, Text } from "@huglead/ui";
import { type ReactNode, type Ref, useState } from "react";
import { useKeepElementFocus } from "../../hooks/useKeepElementFocus";
import { useMisclickGuard } from "../../hooks/useMisclickGuard";
import { useFormatNow } from "../../hooks/useNowTick";
import { CONTENT_NETWORK_NAMES } from "../../lib/content-accounts";
import { dayAndTimeWithin } from "../../lib/content-calendar";
import type { PostOutcome } from "../../lib/content-sending";
import { LoadingRing } from "../LoadingRing";
import { POST_OUTCOME_LABELS } from "./post-labels.constant";
import { POST_FOOT_CLASS } from "./post-layout.constant";

interface OutcomeChipProps {
  className: string;
  outcome: PostOutcome;
}

interface FootProps {
  children?: ReactNode;
  outcome: PostOutcome;
  status?: ReactNode;
}

interface DraftFootProps {
  isSaving: boolean;
  mayPost: boolean;
  onDiscard: () => void;
  onPost: () => void;
  outcome: PostOutcome;
}

interface PostButtonProps {
  isSaving: boolean;
  onPost: () => void;
  ref: Ref<HTMLButtonElement>;
}

interface DiscardMenuProps {
  onDiscard: () => void;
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

const BUTTONS_CLASS = cn("inline-flex shrink-0 max-sm:basis-full");
const MAIN_CLASS = cn("max-sm:h-11 max-sm:flex-1");

export function OutcomeChip({ className, outcome }: Readonly<OutcomeChipProps>) {
  const { color, label } = POST_OUTCOME_LABELS[outcome];

  return (
    <Chip className={className} color={color}>
      {label}
    </Chip>
  );
}

function Foot({ children, outcome, status }: Readonly<FootProps>) {
  return (
    <footer className={cn(POST_FOOT_CLASS, "flex-wrap gap-y-2.5")}>
      <Text
        className="mr-auto inline-flex min-h-9 items-center gap-1.75 text-fg-muted"
        role="status"
      >
        {status}
      </Text>
      <OutcomeChip className="lg:hidden" outcome={outcome} />
      {children}
    </footer>
  );
}

function PostButton({ isSaving, onPost, ref }: Readonly<PostButtonProps>) {
  const isGuarding = useMisclickGuard();

  return (
    <Button
      className={cn(MAIN_CLASS, "rounded-r-none")}
      onClick={() => {
        if (!isGuarding) {
          onPost();
        }
      }}
      ref={ref}
      status={isSaving ? "pending" : "idle"}
    >
      Post
    </Button>
  );
}

function DiscardMenu({ onDiscard }: Readonly<DiscardMenuProps>) {
  return (
    <OptionsMenu
      aria-label="More options"
      options={[{ icon: <TrashIcon />, isDanger: true, label: "Discard", onPick: onDiscard }]}
      trigger={
        <Button className="ml-px w-9 rounded-l-none px-0 max-sm:h-11 max-sm:w-12">
          <ChevronDownIcon />
        </Button>
      }
    />
  );
}

export function DraftFoot({
  isSaving,
  mayPost,
  onDiscard,
  onPost,
  outcome,
}: Readonly<DraftFootProps>) {
  const mainRef = useKeepElementFocus<HTMLButtonElement>();
  const [isPostNow, setIsPostNow] = useState(false);
  const isReady = isPostNow && mayPost;

  return (
    <Foot
      outcome={outcome}
      status={
        isReady ? (
          <>
            <PaperAirplaneIcon aria-hidden="true" className="size-4.5" />
            Goes out right away
          </>
        ) : null
      }
    >
      <div className={BUTTONS_CLASS}>
        {isReady ? (
          <PostButton isSaving={isSaving} onPost={onPost} ref={mainRef} />
        ) : (
          <Button
            className={cn(MAIN_CLASS, "rounded-r-none")}
            disabled={!mayPost}
            onClick={() => setIsPostNow(true)}
            ref={mainRef}
          >
            Post now
          </Button>
        )}
        <DiscardMenu onDiscard={onDiscard} />
      </div>
    </Foot>
  );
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
        <div className={BUTTONS_CLASS}>
          <Button
            className={cn(MAIN_CLASS, onDiscard === null ? "" : "rounded-r-none")}
            disabled={!mayTryAgain}
            onClick={onTryAgain}
            status={isStarting ? "pending" : "idle"}
          >
            Try again
          </Button>
          {onDiscard === null ? null : <DiscardMenu onDiscard={onDiscard} />}
        </div>
      ) : null}
    </Foot>
  );
}
