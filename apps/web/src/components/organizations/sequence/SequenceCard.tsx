import { ChevronDownIcon, ClockIcon } from "@heroicons/react/24/outline";
import { cn } from "@huglead/ui";
import type { ComponentPropsWithoutRef, ReactNode, Ref } from "react";
import { CARD_WIDTH } from "../../../lib/sequence-layout";

export type CardLook =
  "copy" | "lifted" | "open" | "refused" | "selected" | "slot" | "usual" | "wrong";

const LOOKS: Readonly<Record<CardLook, string>> = {
  copy: cn("shadow-step-held ring-2 ring-accent"),
  lifted: cn("z-3 shadow-step-held ring-2 ring-accent"),
  open: cn("shadow-step ring ring-border-strong hover:shadow-step-hover hover:ring-control-line"),
  refused: cn("shadow-step-held ring-2 ring-danger"),
  selected: cn("shadow-step-selected ring-2 ring-accent"),
  slot: cn(
    "bg-accent/7 outline-[1.5px] -outline-offset-1 outline-accent/60 outline-dashed",
    "*:invisible",
  ),
  usual: cn("shadow-step ring ring-border-strong"),
  wrong: cn("shadow-step ring ring-danger hover:shadow-step-hover"),
};

interface SequenceCardProps extends Omit<ComponentPropsWithoutRef<"div">, "style"> {
  height: number;
  look?: CardLook;
  ref?: Ref<HTMLDivElement>;
  x?: number;
  y?: number;
}

export function SequenceCard({
  className,
  height,
  look = "usual",
  x = CARD_WIDTH / 2,
  y = 0,
  ...props
}: Readonly<SequenceCardProps>) {
  return (
    <div
      className={cn(
        "group/card absolute top-0 left-0 flex flex-col rounded-card canvas-glide",
        look === "slot" ? "" : "bg-bg-control",
        LOOKS[look],
        className,
      )}
      style={{ height, translate: `${x - CARD_WIDTH / 2}px ${y}px`, width: CARD_WIDTH }}
      {...props}
    />
  );
}

interface CardHeadProps {
  children: ReactNode;
  className?: string;
}

export function CardHead({ children, className }: Readonly<CardHeadProps>) {
  return (
    <div
      className={cn(
        "flex h-7 shrink-0 items-center rounded-t-card border-b border-border bg-bg-elevated",
        className,
      )}
    >
      {children}
    </div>
  );
}

interface CardTimingProps {
  isEditable?: boolean;
  timing: string | null;
}

export function CardTiming({ isEditable = false, timing }: Readonly<CardTimingProps>) {
  return timing === null ? null : (
    <CardHead
      className={cn(
        "gap-1.25 px-2.75 text-dense/4.5 font-medium whitespace-nowrap tabular-nums",
        isEditable ? "text-fg" : "text-fg-muted",
      )}
    >
      <ClockIcon aria-hidden="true" className="size-3.5 shrink-0 text-fg-muted" />
      {timing}
      {isEditable ? (
        <ChevronDownIcon aria-hidden="true" className="size-3 shrink-0 text-fg-muted" />
      ) : null}
    </CardHead>
  );
}

interface CardNameProps {
  children: string;
}

export function CardName({ children }: Readonly<CardNameProps>) {
  return (
    <span className="min-w-0 flex-1 truncate text-card/5 font-semibold tracking-snug">
      {children}
    </span>
  );
}

interface CardFaceProps extends CardTimingProps {
  name: string;
  tile: ReactNode;
}

export function CardFace({ name, tile, ...timing }: Readonly<CardFaceProps>) {
  return (
    <>
      <CardTiming {...timing} />
      <div className="flex min-h-0 flex-1 items-center gap-2.75 pr-3 pl-2">
        {tile}
        <CardName>{name}</CardName>
      </div>
    </>
  );
}
