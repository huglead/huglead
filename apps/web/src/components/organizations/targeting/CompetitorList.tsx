"use client";

import { PencilSquareIcon, TrashIcon } from "@heroicons/react/24/outline";
import type { ProductDto } from "@huglead/shared/dtos";
import { Button, ButtonIcon, Text } from "@huglead/ui";
import { useId } from "react";
import { useAfterPageData } from "../../../hooks/useAfterPageData";
import { useRemovableItems } from "../../../hooks/useRemovableItems";
import {
  competitorKeys,
  competitorLinks,
  isUnwatched,
  type Competitor,
} from "../../../lib/competitors";
import { isNotFoundOnX } from "../../../lib/x-accounts-not-found";
import { signalSourceIcons } from "../../leads/signal-source-icons";
import { CompetitorLogo } from "./CompetitorLogo";

interface CompetitorListProps {
  canSearch: boolean;
  competitors: readonly Competitor[];
  isReadOnly: boolean;
  onEdit: (index: number) => void;
  onLastRemoved: () => void;
  onRemove: (index: number) => void;
  organizationId: string;
  product: ProductDto | null;
  xHandlesNotFound: readonly string[];
}

const NOT_FOUND = "We couldn't find its X account.";

function missingText(isNotFound: boolean, isMissing: boolean): string | null {
  if (isNotFound) {
    return `${NOT_FOUND} Correct it`;
  }

  return isMissing ? "Add its LinkedIn or X so we can watch it" : null;
}

export function CompetitorList({
  canSearch,
  competitors,
  isReadOnly,
  onEdit,
  onLastRemoved,
  onRemove,
  organizationId,
  product,
  xHandlesNotFound,
}: Readonly<CompetitorListProps>) {
  const listId = useId();
  const isAfterPageData = useAfterPageData();
  const keys = competitorKeys(competitors);
  const { listRef, remove } = useRemovableItems({
    count: competitors.length,
    onLastRemoved,
    onRemove,
  });

  return (
    <ul className="flex flex-col divide-y divide-border" ref={listRef}>
      {competitors.map((competitor, index) => {
        const { name, xHandle } = competitor;
        const isNotFound = isNotFoundOnX(xHandle, xHandlesNotFound);
        const missing = missingText(isNotFound, isUnwatched(competitor, product));
        const links = competitorLinks(competitor);
        const nameId = `${listId}-${String(index)}`;

        return (
          <li
            className="grid min-h-16 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 py-2.5"
            key={keys[index]}
          >
            <CompetitorLogo
              canLookUp={canSearch && !isReadOnly && isAfterPageData}
              className="row-span-2"
              competitor={competitor}
              organizationId={organizationId}
            />
            <Text className="truncate font-medium" id={nameId} title={name}>
              {name}
            </Text>
            {isReadOnly ? null : (
              <div className="flex shrink-0 sm:row-span-2">
                <ButtonIcon
                  aria-label={`Edit ${name}`}
                  data-edit=""
                  onClick={() => onEdit(index)}
                  size="md"
                >
                  <PencilSquareIcon />
                </ButtonIcon>
                <ButtonIcon
                  aria-label={`Remove ${name}`}
                  data-remove=""
                  onClick={() => remove(index)}
                  size="md"
                  variant="danger-hover"
                >
                  <TrashIcon />
                </ButtonIcon>
              </div>
            )}
            <div className="col-start-2 flex min-w-0 flex-col gap-0.5 max-sm:col-end-4">
              {links.length === 0 ? null : (
                <ul className="flex min-w-0 gap-x-3 gap-y-0.5 text-dense/4.5 text-fg-muted max-sm:flex-wrap">
                  {links.map(({ href, label, source, text }) => {
                    const Icon = signalSourceIcons[source];

                    return (
                      <li className="min-w-0" key={source}>
                        <a
                          className="flex min-w-0 items-center gap-1 hover:text-fg hover:underline"
                          href={href}
                          rel="noreferrer"
                          target="_blank"
                          title={text}
                        >
                          <Icon className="size-3.5 shrink-0" />
                          <span className="sr-only">{label}:</span>
                          <span className="truncate">{text}</span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
              {isReadOnly && isNotFound ? (
                <Text className="text-dense/4.5 text-fg-soft">{NOT_FOUND}</Text>
              ) : null}
              {isReadOnly || missing === null ? null : (
                <Button
                  aria-describedby={nameId}
                  className="self-start text-left"
                  onClick={() => onEdit(index)}
                  size="sm"
                  variant="link"
                >
                  {missing}
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
