"use client";

import { ArrowTopRightOnSquareIcon, ChevronDownIcon } from "@heroicons/react/24/outline";
import type { LeadDetailsDto, LeadSignalDto } from "@huglead/shared/dtos";
import { Button, cn, Link } from "@huglead/ui";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  shortSignalLabels,
  type SignalHint,
  signalHint,
  signalKindLabels,
  sourceLinkLabel,
} from "../../lib/lead-labels";
import { HumanDateText } from "../HumanDate";
import { signalKindIcons } from "../signals/signal-icons";
import { ExpandableText } from "./ExpandableText";
import { LeadPanelSection } from "./LeadPanelSection";
import { SourceIcon } from "./SourceIcon";

interface LeadSignalsProps {
  lead: Pick<LeadDetailsDto, "signals" | "whyNow">;
}

interface SignalItemProps {
  hint: SignalHint | null;
  signal: LeadSignalDto;
}

const SHOWN_AT_ONCE = 5;

function SignalItem({ hint, signal }: Readonly<SignalItemProps>) {
  const { kind, postedAt, source, text, url } = signal;
  const Icon = signalKindIcons[kind];
  const detailsId = useId();
  const [isOpen, setIsOpen] = useState(false);
  // Once open, the text itself stands below; a reason is only written here.
  const shownHint = isOpen && hint?.isReason !== true ? null : hint;

  return (
    <li>
      <Button
        aria-controls={detailsId}
        aria-expanded={isOpen}
        className="min-h-10 w-full items-start gap-2.5 px-2 py-2.5 text-sm/5 font-normal"
        color="neutral"
        insetFocus
        onClick={() => setIsOpen(!isOpen)}
        variant="row"
      >
        <Icon className="my-0.5 size-4 shrink-0 text-fg-muted" />
        <span
          className={cn(
            "min-w-0 flex-1 text-left text-fg-soft",
            isOpen ? "wrap-anywhere" : "truncate",
          )}
        >
          <span className="font-medium text-fg">
            <span className="sm:hidden">{shortSignalLabels[kind]}</span>
            <span className="max-sm:hidden">{signalKindLabels[kind]}</span>
          </span>
          {shownHint === null ? null : ` \u00b7 ${shownHint.text}`}
        </span>
        <span className="flex h-5 shrink-0 items-center gap-1.5 text-dense/4.75 text-fg-muted">
          <SourceIcon source={source} />
          <HumanDateText format="past" value={postedAt} />
        </span>
        <ChevronDownIcon
          className={cn(
            "my-0.5 size-4 shrink-0 text-fg-muted motion-safe:transition-transform",
            isOpen ? "rotate-180" : "",
          )}
        />
      </Button>
      <div className="pt-0.5 pr-2 pb-3 pl-8.5" hidden={!isOpen} id={detailsId}>
        {text === null ? null : <ExpandableText lines={4} text={text} toggle="Show" />}
        {url === null ? null : (
          <Link
            className="mt-1.5 inline-flex items-center gap-1 text-label/5 font-medium"
            href={url}
            rel="noopener noreferrer"
            target="_blank"
          >
            {sourceLinkLabel(source)}
            <ArrowTopRightOnSquareIcon className="size-3.5" />
          </Link>
        )}
      </div>
    </li>
  );
}

export function LeadSignals({ lead: { signals, whyNow } }: Readonly<LeadSignalsProps>) {
  const [shownCount, setShownCount] = useState(SHOWN_AT_ONCE);
  const listRef = useRef<HTMLUListElement>(null);

  if (signals.length === 0) {
    return null;
  }

  const loadMore = () => {
    flushSync(() => setShownCount(shownCount + SHOWN_AT_ONCE));
    listRef.current?.children[shownCount]?.querySelector("button")?.focus();
  };

  return (
    <LeadPanelSection
      title={signals.length === 1 ? "1 signal" : `${String(signals.length)} signals`}
    >
      <ul className="-mx-2 -my-1 flex flex-col" ref={listRef}>
        {signals.slice(0, shownCount).map((signal) => (
          <SignalItem hint={signalHint(signal, whyNow)} key={signal.id} signal={signal} />
        ))}
      </ul>
      {signals.length > shownCount ? (
        <Button className="mt-3" onClick={loadMore} size="sm" variant="link">
          Load more
        </Button>
      ) : null}
    </LeadPanelSection>
  );
}
