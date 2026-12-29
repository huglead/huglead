"use client";

import { GITHUB_REPOSITORY_URL, limits } from "@huglead/shared/constants";
import type { LeadUsageDto, LicenseProblemDto } from "@huglead/shared/dtos";
import { Button, CloseButton, cn, GitHubLogo, Heading, Modal, Peaks, Text } from "@huglead/ui";
import { useId } from "react";
import type { BetaPopupState } from "../../lib/beta-popup-state";
import { PEOPLE_CHECKED_HINT } from "../../lib/lead-limit";
import { licenseEmailHref } from "../../lib/license-email";
import { licenseNoteOf } from "../../lib/license-note";
import { isSelfHosted } from "../../lib/self-hosted";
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
  license: LicenseProblemDto | null;
  limit: number;
  titleId: string;
}

interface EndCopy {
  body: string;
  offer: string;
  offerTitle: string;
  title: string;
}

const CONTENT_CLASS = cn("relative flex min-h-0 flex-1 flex-col overflow-y-auto px-6 sm:px-12");
const ACTIONS_CLASS = cn(
  "relative flex shrink-0 flex-col px-6 pt-4 pb-6 sm:flex-row sm:px-12 sm:pt-7 sm:pb-12",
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
          <span className="mt-3 text-heading-36 tracking-title text-balance sm:mt-4 sm:text-heading-44">
            people checked for free
          </span>
        </Heading>
        <Text className="mt-4 max-w-108 text-base/6 text-pretty text-fg-soft">
          {PEOPLE_CHECKED_HINT} No card and no plan to pick in the beta. The public launch is coming
          soon.
        </Text>
        {found > 0 ? (
          <Text className="mt-3 text-base/6 font-medium tabular-nums">
            {found} of {limit} people checked so far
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

function endCopy(limit: number): EndCopy {
  return isSelfHosted
    ? {
        body: `Without a license key Huglead stops at ${String(limit)} people checked. Only the ones who fit become leads, and your leads stay yours to work with.`,
        offer: "Email us for a license key. It goes into LICENSE_KEY on your api.",
        offerTitle: "Lift the limit",
        title: "This account has reached its limit",
      }
    : {
        body: `That's all ${String(limit)} people checked. Only the ones who fit become leads, and your leads stay yours to work with. Huglead has stopped looking for new people. The public launch is coming soon.`,
        offer: `Huglead is open source, so you can host it yourself, with your own API keys. It stops at ${String(limit)} people checked for each account there too, until you add a license key.`,
        offerTitle: "Don't want to wait?",
        title: "You've reached the end of the beta",
      };
}

function End({ license, limit, titleId }: Readonly<EndProps>) {
  const { body, offer, offerTitle, title } = endCopy(limit);

  return (
    <>
      <div className={cn(CONTENT_CLASS, "pt-12 sm:pt-16")}>
        <Heading
          className="max-w-120 text-heading-36 tracking-title text-balance sm:text-heading-54"
          id={titleId}
          level={2}
        >
          {title}
        </Heading>
        <Text className="mt-4 text-base/6 text-pretty text-fg-soft">{body}</Text>
        {license === null ? null : (
          <Text className="mt-3 text-base/6 font-medium text-balance">
            {licenseNoteOf(license)}
          </Text>
        )}
        <Heading className="mt-6 sm:mt-8" level={3}>
          {offerTitle}
        </Heading>
        <Text className="mt-1.5 text-base/6 text-pretty text-fg-soft">{offer}</Text>
      </div>
      <div className={ACTIONS_CLASS}>
        {isSelfHosted ? (
          <Button href={licenseEmailHref} size="lg">
            Email us for a license
          </Button>
        ) : (
          <Button href={GITHUB_REPOSITORY_URL} rel="noopener" size="lg" target="_blank">
            <GitHubLogo className="size-4.5" />
            View on GitHub
          </Button>
        )}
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
          <End
            license={usage?.license ?? null}
            limit={usage?.limit ?? limits.MAX_BETA_LEADS_PER_ACCOUNT}
            titleId={titleId}
          />
        ) : (
          <Welcome isReopened={isReopened} onClose={onClose} titleId={titleId} usage={usage} />
        )}
        <CloseButton className="absolute top-4 right-4" onClick={onClose} />
      </div>
    </Modal>
  );
}
