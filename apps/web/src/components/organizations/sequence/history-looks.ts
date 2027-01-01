import {
  ChatBubbleLeftRightIcon,
  CheckIcon,
  ExclamationTriangleIcon,
  FlagIcon,
  HandRaisedIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import type { SequenceEventDto } from "@huglead/shared/dtos";
import { sequenceStepDefinitions } from "@huglead/shared/sequence";
import { cn } from "@huglead/ui";
import type { ComponentType, SVGProps } from "react";
import { stepIcons } from "./step-looks";

export interface HistoryLook {
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
  tone: string;
}

export const QUIET = cn("bg-bg-chip text-fg-soft");
export const NEXT = cn("bg-bg-dialog text-accent inset-ring-[1.5px] inset-ring-accent");

const OURS = cn("bg-accent-tint text-accent-ink");
const GOOD = cn("bg-success-tint text-success-ink");

const LOOKS: Readonly<Record<Exclude<SequenceEventDto["kind"], "done" | "skipped">, HistoryLook>> =
  {
    accepted: { Icon: CheckIcon, tone: GOOD },
    bounced: { Icon: ExclamationTriangleIcon, tone: cn("bg-warning-tint text-warning-ink") },
    declined: { Icon: XMarkIcon, tone: QUIET },
    finished: { Icon: FlagIcon, tone: QUIET },
    known: { Icon: CheckIcon, tone: GOOD },
    replied: { Icon: ChatBubbleLeftRightIcon, tone: GOOD },
    stopped: { Icon: HandRaisedIcon, tone: QUIET },
  };

export function lookOfEvent(event: SequenceEventDto): HistoryLook {
  switch (event.kind) {
    case "done": {
      const { type } = event;
      const isTidy = sequenceStepDefinitions[type].kind === "tidy";
      return { Icon: stepIcons[type], tone: isTidy ? QUIET : OURS };
    }
    case "skipped":
      return { Icon: stepIcons[event.type], tone: QUIET };
    default:
      return LOOKS[event.kind];
  }
}
