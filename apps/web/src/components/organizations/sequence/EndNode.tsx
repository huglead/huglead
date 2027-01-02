import { FlagIcon } from "@heroicons/react/24/outline";
import { Button, cn } from "@huglead/ui";
import type { ReactNode } from "react";
import { END_HEIGHT, END_WIDTH, type PlacedWire } from "../../../lib/sequence-layout";
import { placeKey, type PeoplePlace } from "../../../lib/sequence-people";
import { PeopleNumber } from "./PeopleNumber";
import { veilClass } from "./veil";

interface EndNodeProps {
  badge: ReactNode;
  count: number;
  isDim: boolean;
  isSelected: boolean;
  onShow: (place: PeoplePlace) => void;
  place: PeoplePlace;
  wire: PlacedWire;
}

export function EndNode({
  badge,
  count,
  isDim,
  isSelected,
  onShow,
  place,
  wire: { bottom, x },
}: Readonly<EndNodeProps>) {
  return (
    <Button
      className={cn(
        "absolute top-0 left-0 justify-center gap-1.25 rounded-full bg-bg-control",
        "text-sm/5 font-medium canvas-glide",
        isSelected ? "ring-2 ring-accent" : "ring ring-border-strong hover:ring-control-line",
        veilClass(isDim),
      )}
      color="neutral"
      data-people={placeKey(place)}
      insetFocus
      onClick={() => onShow(place)}
      style={{
        height: END_HEIGHT,
        translate: `${x - END_WIDTH / 2}px ${bottom}px`,
        width: END_WIDTH,
      }}
      touchTarget={false}
      variant="bare"
    >
      <FlagIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <PeopleNumber className="text-fg" count={count} />
      finished
      {badge}
    </Button>
  );
}
