import { BoltIcon, ChevronDownIcon, ClockIcon } from "@heroicons/react/24/outline";
import type { LeadInSequenceDto, SequenceDto, SequenceEventDto } from "@huglead/shared/dtos";
import { sequenceStepDefinitions } from "@huglead/shared/sequence";
import { Button, cn } from "@huglead/ui";
import { signalLabel } from "../../../lib/lead-labels";
import { eventText } from "../../../lib/sequence-history";
import { waitingText } from "../../../lib/sequence-people";
import { signalBodyOf } from "../../../lib/signal-body";
import { SignalCard } from "../../leads/SignalCard";
import { lookOfEvent, NEXT, QUIET } from "./history-looks";
import { HistoryQuote } from "./HistoryQuote";
import { HistoryRow } from "./HistoryRow";
import { LiveTurnTime } from "./LiveTurnTime";
import { SequenceTime } from "./SequenceTime";
import { stepIcons } from "./step-looks";

interface LeadHistoryProps {
  isPostOpen: boolean;
  lead: LeadInSequenceDto;
  onTogglePost: () => void;
  sequence: SequenceDto;
}

function textOf(event: SequenceEventDto): { subject: string | null; text: string } | null {
  if (event.kind === "replied") {
    return event.text === "" ? null : { subject: null, text: event.text };
  }

  return event.kind === "done" && event.text !== null
    ? { subject: event.subject, text: event.text }
    : null;
}

export function LeadHistory({
  isPostOpen,
  lead: { enteredAt, events, signal, turn },
  onTogglePost,
  sequence,
}: Readonly<LeadHistoryProps>) {
  const enteredOn = <SequenceTime at={enteredAt} form="day" />;
  const isOnlyRow = events.length === 0 && turn === null;

  return (
    <ol className="flex flex-col pt-2">
      {signal === null ? (
        <HistoryRow
          end={enteredOn}
          isLast={isOnlyRow}
          look={{ Icon: BoltIcon, tone: QUIET }}
          title="New lead"
        />
      ) : (
        <HistoryRow
          end={enteredOn}
          isLast={isOnlyRow}
          look={{ Icon: BoltIcon, tone: QUIET }}
          title={
            <Button
              aria-expanded={isPostOpen}
              className="-mx-1 -my-0.5 max-w-[calc(100%+0.5rem)] gap-1 rounded-chip px-1 py-0.5 text-sm/5 font-medium hover:bg-bg-hover"
              color="strong"
              onClick={onTogglePost}
              variant="bare"
            >
              <span className="min-w-0">{signalLabel(signal)}</span>
              <ChevronDownIcon
                aria-hidden="true"
                className={cn(
                  "size-3.5 shrink-0 text-fg-muted motion-safe:transition-transform",
                  isPostOpen ? "rotate-180" : "",
                )}
              />
            </Button>
          }
        >
          {isPostOpen ? (
            <div className="mt-1.5 animate-swap-in">
              <SignalCard body={signalBodyOf(signal)} signal={signal} />
            </div>
          ) : null}
        </HistoryRow>
      )}
      {events.map((event, index) => {
        const text = textOf(event);

        return (
          <HistoryRow
            end={<SequenceTime at={event.at} form="day" />}
            isLast={turn === null && index === events.length - 1}
            key={event.id}
            look={lookOfEvent(event)}
            title={eventText(event, events.slice(0, index))}
          >
            {text === null ? null : <HistoryQuote {...text} />}
          </HistoryRow>
        );
      })}
      {turn === null ? null : (
        <HistoryRow
          end={<LiveTurnTime sequence={sequence} turn={turn} />}
          isLast
          look={{ Icon: turn.isAsked ? ClockIcon : stepIcons[turn.type], tone: NEXT }}
          title={turn.isAsked ? waitingText(turn.type) : sequenceStepDefinitions[turn.type].name}
        />
      )}
    </ol>
  );
}
