import { Button, cn } from "@huglead/ui";
import type { ReactNode } from "react";
import type { PlacedStep } from "../../../lib/sequence-layout";
import { placeKey, type PeoplePlace } from "../../../lib/sequence-people";
import { CardName, CardTiming, SequenceCard } from "./SequenceCard";
import { StepCount } from "./StepCount";
import { veilClass } from "./veil";

interface PeopleCardProps extends Pick<PlacedStep, "height" | "x" | "y"> {
  badge?: ReactNode;
  count?: number | null;
  isDim: boolean;
  isSelected: boolean;
  name: string;
  onShow: (place: PeoplePlace) => void;
  place: PeoplePlace;
  spokenCount: string;
  tile: ReactNode;
  timing?: string | null;
}

/** A card of a running sequence. A click lists the people behind it. */
export function PeopleCard({
  badge = null,
  count = null,
  height,
  isDim,
  isSelected,
  name,
  onShow,
  place,
  spokenCount,
  tile,
  timing = null,
  x,
  y,
}: Readonly<PeopleCardProps>) {
  const show = () => onShow(place);

  return (
    <SequenceCard
      className={veilClass(isDim)}
      height={height}
      look={isSelected ? "selected" : "open"}
      x={x}
      y={y}
    >
      <CardTiming timing={timing} />
      <Button
        aria-label={`${name}, ${spokenCount}`}
        className="min-h-0 w-full flex-1 gap-2.75 rounded-card pr-3 pl-2"
        color="strong"
        data-people={placeKey(place)}
        insetFocus
        onClick={show}
        touchTarget={false}
        variant="bare"
      >
        {tile}
        <CardName>{name}</CardName>
      </Button>
      {count === null ? null : (
        <StepCount className={cn(isDim ? "opacity-40" : "")} count={count} onShow={show} />
      )}
      {badge}
    </SequenceCard>
  );
}
