"use client";

import type {
  LeadInSequenceDto,
  SendingAccountKind,
  SequencePeopleDto,
  SequenceStep,
} from "@huglead/shared/dtos";
import { sequenceStepDefinitions, waitText } from "@huglead/shared/sequence";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useCanvasView, type CanvasFocus } from "../../../hooks/useCanvasView";
import { useTextWidth } from "../../../hooks/useTextWidth";
import {
  CARD_BODY_HEIGHT,
  COUNT_ROOM,
  END_HEIGHT,
  layoutSequence,
  wireIdOf,
  type PlacedPill,
  type PlacedWire,
  type SequenceLayout,
} from "../../../lib/sequence-layout";
import { EVERYBODY, placeKey, placeOfLead, type PeoplePlace } from "../../../lib/sequence-people";
import { wayOf } from "../../../lib/sequence-way";
import { LeadPhoto } from "../../leads/LeadPhoto";
import { CanvasStage } from "./CanvasStage";
import { EndNode } from "./EndNode";
import { FIRST_CARD, FirstTile } from "./FirstCard";
import { MovedDots } from "./MovedDots";
import { PathPill } from "./PathPill";
import { PeopleCard } from "./PeopleCard";
import { StepTile } from "./StepTile";

interface RunningCanvasProps {
  campaignId: string;
  heldOn: readonly SendingAccountKind[];
  isLeadOpen: boolean;
  lead: LeadInSequenceDto | null;
  onPress: () => void;
  onShow: (place: PeoplePlace) => void;
  panel: ReactNode;
  people: SequencePeopleDto;
  place: PeoplePlace | null;
  steps: readonly SequenceStep[];
}

function focusOf({ steps, wires }: SequenceLayout, place: PeoplePlace | null): CanvasFocus | null {
  if (place === null) {
    return null;
  }

  const key = placeKey(place);

  if ("all" in place) {
    return { height: CARD_BODY_HEIGHT, key, x: 0, y: 0 };
  }

  if ("step" in place) {
    const placed = steps.find(({ entry }) => entry.step.id === place.step);
    return placed === undefined
      ? null
      : { height: placed.height, key, sideRoom: COUNT_ROOM, x: placed.x, y: placed.y };
  }

  const end = wires.find(({ isEnd, line }) => isEnd && line === place.end);
  return end === undefined ? null : { height: END_HEIGHT, key, x: end.x, y: end.bottom };
}

/** Only an invitation counts its answers. Whoever replied is in the lists of the finished. */
function answersUnder(
  { path, step: { id, type } }: PlacedPill,
  { accepted, declined }: SequencePeopleDto,
): number | null {
  return type === "connect" ? ((path === "yes" ? accepted : declined)[id] ?? 0) : null;
}

export function RunningCanvas({
  campaignId,
  heldOn,
  isLeadOpen,
  lead,
  onPress,
  onShow,
  panel,
  people,
  place,
  steps,
}: Readonly<RunningCanvasProps>) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const measureText = useTextWidth();
  const [startsAtLead] = useState(isLeadOpen);
  const layout = useMemo(() => layoutSequence(steps, measureText), [measureText, steps]);
  const leadPlace = lead === null ? null : placeOfLead(lead);
  const plane = useCanvasView({
    campaignId,
    canvasRef,
    focus: focusOf(layout, leadPlace ?? place),
    hasPanel: panel !== null,
    layout,
    startsAtFocus: startsAtLead && lead !== null,
  });
  const way = lead === null ? null : wayOf(layout, lead);
  const selected = isLeadOpen || place === null ? null : placeKey(place);
  const leadKey = leadPlace === null ? null : placeKey(leadPlace);

  const badgeAt = (key: string) =>
    lead === null || key !== leadKey ? null : (
      <span
        className="absolute -top-3.25 -right-3.25 z-1 grid rounded-full ring-3 ring-bg outline-2 outline-offset-3 outline-accent"
        data-lead-here
      >
        <LeadPhoto className="size-6 text-kbd" lead={lead.lead} />
      </span>
    );

  const nodeBehind = (wire: PlacedWire) => {
    const placed = layout.steps.find(({ entry }) => wireIdOf(entry) === wire.id);

    if (placed === undefined) {
      const end = { end: wire.line };
      const key = placeKey(end);

      return (
        <EndNode
          badge={badgeAt(key)}
          count={people.ends[wire.line] ?? 0}
          isDim={way !== null && !way.wires.has(wire.id)}
          isSelected={selected === key}
          key={wire.id}
          onShow={onShow}
          place={end}
          wire={wire}
        />
      );
    }

    const { entry, height, x, y } = placed;
    const { id, type, wait } = entry.step;
    const { channel, name } = sequenceStepDefinitions[type];
    const count = people.steps[id] ?? 0;
    const key = placeKey({ step: id });

    return (
      <PeopleCard
        badge={badgeAt(key)}
        count={count}
        height={height}
        isDim={way !== null && !way.steps.has(id)}
        isSelected={selected === key}
        key={id}
        name={name}
        onShow={onShow}
        place={{ step: id }}
        spokenCount={`${count.toLocaleString("en-US")} on this step`}
        tile={<StepTile isHeld={heldOn.includes(channel)} type={type} />}
        timing={entry.hasWait ? waitText(wait) : null}
        x={x}
        y={y}
      />
    );
  };

  return (
    <>
      <CanvasStage
        canvasRef={canvasRef}
        isStarted
        layout={layout}
        onPress={onPress}
        plane={plane}
        way={way}
      >
        <PeopleCard
          height={CARD_BODY_HEIGHT}
          isDim={false}
          isSelected={selected === placeKey(EVERYBODY)}
          name={FIRST_CARD}
          onShow={onShow}
          place={EVERYBODY}
          spokenCount="everybody who came in"
          tile={<FirstTile />}
          x={0}
          y={0}
        />
        {layout.wires.flatMap((wire) => [
          ...layout.pills
            .filter(({ wireId }) => wireId === wire.id)
            .map((pill) => (
              <PathPill
                count={answersUnder(pill, people)}
                isDim={way !== null && !way.wires.has(wire.id)}
                key={pill.id}
                pill={pill}
              />
            )),
          nodeBehind(wire),
        ])}
        {isLeadOpen ? null : <MovedDots layout={layout} people={people} />}
      </CanvasStage>
      {panel}
    </>
  );
}
