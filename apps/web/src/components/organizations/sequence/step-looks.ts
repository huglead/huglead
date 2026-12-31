import {
  ArrowUturnRightIcon,
  ChatBubbleBottomCenterTextIcon,
  ChatBubbleLeftEllipsisIcon,
  EnvelopeIcon,
  EyeIcon,
  HandThumbUpIcon,
  RssIcon,
  UserMinusIcon,
  UserPlusIcon,
} from "@heroicons/react/24/outline";
import type { SequenceStepType } from "@huglead/shared/dtos";
import type { SequenceStepKind } from "@huglead/shared/sequence";
import { cn } from "@huglead/ui";
import type { ComponentType, SVGProps } from "react";

export const stepIcons: Readonly<Record<SequenceStepType, ComponentType<SVGProps<SVGSVGElement>>>> =
  {
    comment: ChatBubbleBottomCenterTextIcon,
    connect: UserPlusIcon,
    email: EnvelopeIcon,
    follow: RssIcon,
    followup: ArrowUturnRightIcon,
    like: HandThumbUpIcon,
    message: ChatBubbleLeftEllipsisIcon,
    visit: EyeIcon,
    withdraw: UserMinusIcon,
  };

export const stepTileColors: Readonly<Record<SequenceStepKind, string>> = {
  send: cn("bg-accent-fill text-accent-fg"),
  tidy: cn("bg-bg-chip text-fg-soft"),
  touch: cn("bg-accent-tint text-accent-ink"),
};
