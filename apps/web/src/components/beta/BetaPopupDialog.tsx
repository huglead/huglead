"use client";

import { GITHUB_REPOSITORY_URL, limits } from "@huglead/shared/constants";
import type { LeadUsageDto } from "@huglead/shared/dtos";
import { Button, CloseButton, cn, GitHubLogo, Heading, Modal, Peaks, Text } from "@huglead/ui";
import { useId } from "react";
import type { BetaPopupState } from "../../hooks/useBetaPopup";
import { licenseEmailHref } from "../../lib/license-email";
import { DIALOG_WIDTH_LARGE } from "../dialog-width";

interface BetaPopupDialogProps {
  isReopened: boolean;
  onClose: () => void;
  state: BetaPopupState;
  usage: LeadUsageDto | undefined;
}

interface WelcomeProps {
  isReopened: boolean;
  onClose: () => void;
  titleId: string;
  usage: LeadUsageDto | undefined;
}

interface EndProps {
  limit: number;
  titleId: string;
}

const CONTENT_CLASS = cn("relative flex min-h-0 flex-1 flex-col overflow-y-auto px-6 sm:px-12");
const ACTIONS_CLASS = cn(
  "relative flex shrink-0 flex-col gap-2.5 px-6 pt-4 pb-6 sm:flex-row sm:px-12 sm:pt-7 sm:pb-12",
);

function Welcome({ isReopened, onClose, titleId, usage }: Readonly<WelcomeProps>) {
  const limit = usage?.limit ?? limits.MAX_BETA_LEADS_PER_ACCOUNT;
  const found = usage?.found ?? 0;

  return (
    <>
      <div className={cn(CONTENT_CLASS, "pt-12 sm:pt-16")}>
        <Heading className="mt-auto flex flex-col" id={titleId} level={2}>
          <span className="-ml-[0.055em] text-[8.5rem]/[0.86] tracking-price sm:text-[13rem]/[0.86]">
            {limit}
          </span>{" "}
          <span className="mt-3 text-heading-36 tracking-title sm:mt-4 sm:text-heading-44">
            leads on us
          </span>
        </Heading>
        <Text className="mt-4 max-w-108 text-base/6 text-fg-soft">
          Welcome to the Huglead beta. It&apos;s free: no card and no plan to pick. The public
          launch is coming soon.
        </Text>
        {found > 0 ? (
          <Text className="mt-3 text-base/6 font-medium tabular-nums">
            {found} of {limit} found so far
          </Text>
        ) : null}
      </div>
      <div className={ACTIONS_CLASS}>
        <Button onClick={onClose} size="lg">
          {isReopened ? "Back to Huglead" : "Start finding leads"}
        </Button>
      </div>
    </>
  );
}

function End({ limit, titleId }: Readonly<EndProps>) {
  return (
    <>
      <div className={cn(CONTENT_CLASS, "pt-12 sm:pt-16")}>
        <Heading
          className="max-w-120 text-heading-36 tracking-title text-balance sm:text-heading-54"
          id={titleId}
          level={2}
        >
          You&apos;ve reached the end of the beta
        </Heading>
        <Text className="mt-4 text-base/6 text-pretty text-fg-soft">
          That&apos;s all {limit} leads, hidden and rejected ones included. They stay yours to work
          with, but Huglead has stopped looking for new ones. The public launch is coming soon.
        </Text>
        <Heading className="mt-6 sm:mt-8" level={3}>
          Don&apos;t want to wait?
        </Heading>
        <Text className="mt-1.5 text-base/6 text-pretty text-fg-soft">
          Run Huglead yourself. The code is on GitHub. Finding more than {limit} leads there takes a
          license key. Email us to get one.
        </Text>
      </div>
      <div className={ACTIONS_CLASS}>
        <Button href={licenseEmailHref} size="lg">
          Email us for a license
        </Button>
        <Button
          color="neutral"
          href={GITHUB_REPOSITORY_URL}
          rel="noopener"
          size="lg"
          target="_blank"
          variant="outline"
        >
          <GitHubLogo className="size-4.5" />
          View the code on GitHub
        </Button>
      </div>
    </>
  );
}

export function BetaPopupDialog({
  isReopened,
  onClose,
  state,
  usage,
}: Readonly<BetaPopupDialogProps>) {
  const titleId = useId();

  return (
    <Modal
      height="max-sm:h-full max-sm:max-h-full"
      labelledBy={titleId}
      onClose={onClose}
      width={DIALOG_WIDTH_LARGE}
    >
      <div
        className={cn(
          "relative flex min-h-0 flex-1 flex-col",
          "bg-linear-to-b/srgb from-sky-top via-sky-mid via-45% to-bg-dialog",
        )}
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 overflow-clip mask-[linear-gradient(black_50%,transparent)]"
        >
          <Peaks className="absolute top-0 -right-85 h-[130%] sm:-right-54" />
        </div>
        {state === "end" ? (
          <End limit={usage?.limit ?? limits.MAX_BETA_LEADS_PER_ACCOUNT} titleId={titleId} />
        ) : (
          <Welcome isReopened={isReopened} onClose={onClose} titleId={titleId} usage={usage} />
        )}
        <CloseButton className="absolute top-4 right-4" onClick={onClose} />
      </div>
    </Modal>
  );
}
