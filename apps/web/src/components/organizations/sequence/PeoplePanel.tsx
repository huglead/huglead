"use client";

import { FlagIcon } from "@heroicons/react/24/outline";
import type { SequenceDto } from "@huglead/shared/dtos";
import { sequenceStepDefinitions } from "@huglead/shared/sequence";
import { Heading, useDismissable } from "@huglead/ui";
import { useEffect, useRef } from "react";
import { useSequencePeople, type PeopleOfSequence } from "../../../hooks/useSequencePeople";
import { placeKey, stepTypeAt } from "../../../lib/sequence-people";
import { LoadErrorRetry } from "../../LoadErrorRetry";
import { CanvasPanel } from "./CanvasPanel";
import { CardTile } from "./CardTile";
import { FIRST_CARD, FirstTile } from "./FirstCard";
import { PeopleEmptyState } from "./PeopleEmptyState";
import { PeopleGroup } from "./PeopleGroup";
import { PeopleSkeleton } from "./PeopleSkeleton";
import { StepTile } from "./StepTile";

interface PeoplePanelProps {
  leftLeadId: string | null;
  list: PeopleOfSequence;
  onClose: () => void;
  onOpen: (leadId: string) => void;
  sequence: SequenceDto;
}

function FinishedTile() {
  return (
    <CardTile className="bg-bg-chip text-fg-soft">
      <FlagIcon aria-hidden="true" />
    </CardTile>
  );
}

export function PeoplePanel({
  leftLeadId,
  list,
  onClose,
  onOpen,
  sequence,
}: Readonly<PeoplePanelProps>) {
  const { place } = list;
  const panelRef = useRef<HTMLElement>(null);
  const openedFrom = useRef(leftLeadId);
  const { data: groups, isError, refetch } = useSequencePeople(list);
  const key = placeKey(place);
  const type = stepTypeAt(sequence.steps, place);
  const title =
    type === null ? ("all" in place ? FIRST_CARD : "Finished") : sequenceStepDefinitions[type].name;

  useDismissable(true, onClose, undefined, { closeOnOutsideClick: false });

  useEffect(() => {
    const { current: panel } = panelRef;
    const row =
      openedFrom.current === null
        ? null
        : panel?.querySelector<HTMLElement>(`[data-lead="${CSS.escape(openedFrom.current)}"]`);
    openedFrom.current = null;

    if (row == null) {
      panel?.focus({ preventScroll: true });
    } else {
      row.focus();
    }
  }, [key]);

  return (
    <CanvasPanel
      header={
        <>
          {type === null ? (
            "all" in place ? (
              <FirstTile />
            ) : (
              <FinishedTile />
            )
          ) : (
            <StepTile type={type} />
          )}
          <Heading className="min-w-0 flex-1 truncate text-base/5.5" level={2}>
            {title}
          </Heading>
        </>
      }
      isTall
      label={title}
      onClose={onClose}
      ref={panelRef}
    >
      {groups === undefined ? (
        isError ? (
          <LoadErrorRetry message="We couldn't load these people." onRetry={() => void refetch()} />
        ) : (
          <PeopleSkeleton />
        )
      ) : groups.length === 0 ? (
        <PeopleEmptyState />
      ) : (
        <div className="-mx-2">
          {groups.map((group) => (
            <PeopleGroup
              group={group}
              isAlone={groups.length === 1}
              key={group.group}
              onOpen={onOpen}
              place={list}
              sequence={sequence}
              type={type}
            />
          ))}
        </div>
      )}
    </CanvasPanel>
  );
}
