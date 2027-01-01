"use client";

import type { PeopleGroupDto, SequenceDto, SequenceStepType } from "@huglead/shared/dtos";
import { Button } from "@huglead/ui";
import { useMorePeople, type PeopleOfSequence } from "../../../hooks/useSequencePeople";
import { leadInSequenceHref } from "../../../lib/campaigns";
import { groupName, joinedPeople } from "../../../lib/sequence-people";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { LiveTurnTime } from "./LiveTurnTime";
import { PersonRow } from "./PersonRow";
import { SequenceTime } from "./SequenceTime";

interface PeopleGroupProps {
  group: PeopleGroupDto;
  isAlone: boolean;
  onOpen: (leadId: string) => void;
  place: PeopleOfSequence;
  sequence: SequenceDto;
  type: SequenceStepType | null;
}

export function PeopleGroup({
  group: { count, group, people },
  isAlone,
  onOpen,
  place,
  sequence,
  type,
}: Readonly<PeopleGroupProps>) {
  const { slug } = useActiveOrganization();
  const more = useMorePeople(place, group);
  const name = groupName(group, type, isAlone);
  const shown = joinedPeople([people, ...(more.data?.pages ?? [])]);

  const timeOf = (at: string | null) => {
    if (type !== null && (group === "next" || group === "waiting")) {
      return at === null ? (
        "Now"
      ) : (
        <LiveTurnTime sequence={sequence} turn={{ at, isAsked: group === "waiting", type }} />
      );
    }

    return at === null ? null : <SequenceTime at={at} form="day" />;
  };

  return (
    <section className="mb-3 last:mb-0">
      {name === null ? null : (
        <h3 className="px-2 pb-1 text-dense/4.75 font-medium text-fg-muted">
          {name} <span className="tabular-nums">{count.toLocaleString("en-US")}</span>
        </h3>
      )}
      <ul className="flex flex-col">
        {shown.map((person) => (
          <PersonRow
            end={timeOf(person.at)}
            href={leadInSequenceHref(slug, place.campaignId, person.id)}
            key={person.id}
            onOpen={onOpen}
            person={person}
          />
        ))}
      </ul>
      {shown.length < count ? (
        <div className="px-2 pt-2">
          <Button
            color="neutral"
            failedLabel="Try again"
            onClick={() => void more.fetchNextPage()}
            size="sm"
            status={more.isFetchingNextPage ? "pending" : more.isError ? "error" : "idle"}
            variant="outline"
          >
            Load more
          </Button>
        </div>
      ) : null}
    </section>
  );
}
