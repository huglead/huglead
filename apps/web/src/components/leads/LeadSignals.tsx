"use client";

import { ChevronDownIcon } from "@heroicons/react/24/outline";
import type { LeadDetailsDto, LeadSignalDto } from "@huglead/shared/dtos";
import { Button, cn } from "@huglead/ui";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { shortSignalLabels, signalKindLabels, sourceNames } from "../../lib/lead-labels";
import { signalBodyOf } from "../../lib/signal-body";
import { HumanDateText } from "../HumanDate";
import { signalKindIcons } from "../signals/signal-icons";
import { LeadPanelSection } from "./LeadPanelSection";
import { SignalCard } from "./SignalCard";
import { SourceLogo } from "./SourceLogo";

interface LeadSignalsProps {
  lead: Pick<LeadDetailsDto, "signals">;
}

interface SignalItemProps {
  signal: LeadSignalDto;
  startsOpen: boolean;
}

interface SignalLineProps {
  signal: Pick<LeadSignalDto, "kind" | "postedAt" | "source">;
}

const SHOWN_AT_ONCE = 5;
const ROW = cn("min-h-10 w-full items-center gap-2.5 px-2 text-sm/5");
const PLAIN_ROW = cn(
  "flex rounded-control pr-8.5",
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
);

function SignalLine({ signal: { kind, postedAt, source } }: Readonly<SignalLineProps>) {
  const Icon = signalKindIcons[kind];

  return (
    <>
      <Icon aria-hidden="true" className="size-4 shrink-0 text-fg-muted" />
      <span className="min-w-0 flex-1 truncate text-left font-medium text-fg">
        <span className="sm:hidden">{shortSignalLabels[kind]}</span>
        <span className="max-sm:hidden">{signalKindLabels[kind]}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-dense/4.75 text-fg-muted">
        <SourceLogo size="sm" source={source} />
        <span className="sr-only">on {sourceNames[source]}</span>
        <HumanDateText format="past" value={postedAt} />
      </span>
    </>
  );
}

function SignalItem({ signal, startsOpen }: Readonly<SignalItemProps>) {
  const cardId = useId();
  const [isOpen, setIsOpen] = useState(startsOpen);
  const body = signalBodyOf(signal);

  if (body === null && signal.url === null) {
    return (
      <li>
        <div className={cn(ROW, PLAIN_ROW)} tabIndex={-1}>
          <SignalLine signal={signal} />
        </div>
      </li>
    );
  }

  return (
    <li>
      <Button
        aria-controls={cardId}
        aria-expanded={isOpen}
        className={ROW}
        color="neutral"
        insetFocus
        onClick={() => setIsOpen(!isOpen)}
        variant="row"
      >
        <SignalLine signal={signal} />
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 text-fg-muted motion-safe:transition-transform",
            isOpen ? "rotate-180" : "",
          )}
        />
      </Button>
      <div className="px-2 pt-0.5 pb-3.5" hidden={!isOpen} id={cardId}>
        {isOpen ? <SignalCard body={body} signal={signal} /> : null}
      </div>
    </li>
  );
}

export function LeadSignals({ lead: { signals } }: Readonly<LeadSignalsProps>) {
  const [newestId] = useState(signals[0]?.id);
  const [shownCount, setShownCount] = useState(SHOWN_AT_ONCE);
  const listRef = useRef<HTMLUListElement>(null);

  if (signals.length === 0) {
    return null;
  }

  const loadMore = () => {
    flushSync(() => setShownCount(shownCount + SHOWN_AT_ONCE));
    listRef.current?.children[shownCount]
      ?.querySelector<HTMLElement>("button, [tabindex]")
      ?.focus();
  };

  return (
    <LeadPanelSection
      title={signals.length === 1 ? "1 signal" : `${String(signals.length)} signals`}
    >
      <ul className="-mx-2 -my-1 flex flex-col" ref={listRef}>
        {signals.slice(0, shownCount).map((signal) => (
          <SignalItem key={signal.id} signal={signal} startsOpen={signal.id === newestId} />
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
