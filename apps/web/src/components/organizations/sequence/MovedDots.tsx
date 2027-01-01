"use client";

import type { SequencePeopleDto } from "@huglead/shared/dtos";
import { useState } from "react";
import { wirePath, type PlacedWire, type SequenceLayout } from "../../../lib/sequence-layout";
import { wiresMovedOn } from "../../../lib/sequence-way";

interface MovedDotsProps {
  layout: SequenceLayout;
  people: SequencePeopleDto;
}

interface SeenPeople {
  people: SequencePeopleDto;
  round: number;
  wires: readonly PlacedWire[];
}

/** Whoever moved on since the last look travels along the line once. */
export function MovedDots({ layout, people }: Readonly<MovedDotsProps>) {
  const [seen, setSeen] = useState<SeenPeople>({ people, round: 0, wires: [] });

  if (seen.people !== people) {
    setSeen({
      people,
      round: seen.round + 1,
      wires: wiresMovedOn(layout, seen.people, people),
    });
  }

  return seen.wires.map((wire) => (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-0 left-0 size-2.25 rounded-full bg-accent-fill opacity-0 motion-safe:animate-travel"
      data-moved={wire.id}
      key={`${String(seen.round)}-${wire.id}`}
      style={{ offsetPath: `path("${wirePath(wire)}")` }}
    />
  ));
}
