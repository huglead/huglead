"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { productLimits } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import { Button, Presence, Text } from "@huglead/ui";
import { useId, useRef, useState } from "react";
import type { TargetingForm } from "../../../hooks/useTargetingDraft";
import { openedIndex, type OpenedCompetitor } from "../../../lib/competitor-merge";
import type { Competitor } from "../../../lib/competitors";
import { limitNotice } from "../../../lib/typed-values";
import { LabeledGroup } from "../../forms/LabeledGroup";
import { CompetitorDialog } from "./CompetitorDialog";
import { CompetitorList } from "./CompetitorList";

const { MAX_ITEMS } = productLimits.competitors;

interface OpenedDialog extends OpenedCompetitor {
  id: number;
}

interface CompetitorsFieldProps {
  canSearch?: boolean;
  organizationId: string;
  product: ProductDto | null;
  targeting: TargetingForm;
  xHandlesNotFound?: readonly string[];
}

export function CompetitorsField({
  canSearch = true,
  organizationId,
  product,
  targeting,
  xHandlesNotFound = [],
}: Readonly<CompetitorsFieldProps>) {
  const { change, isReadOnly, values } = targeting;
  const { competitors } = values;
  const limitId = useId();
  const addRef = useRef<HTMLButtonElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const lastId = useRef(0);
  const saved = useRef<{ index: number; notice: string } | null>(null);
  const [opened, setOpened] = useState<OpenedDialog | null>(null);
  const [notice, setNotice] = useState("");
  const isFull = competitors.length >= MAX_ITEMS;
  const editedIndex = opened === null ? -1 : openedIndex(competitors, opened);

  const open = (stored: Competitor | null) =>
    setOpened({ among: competitors, id: (lastId.current += 1), stored });

  const handleSave = (competitor: Competitor) => {
    const isNew = editedIndex === -1;
    const index = isNew ? competitors.length : editedIndex;
    change({ competitors: competitors.toSpliced(index, 1, competitor) });
    saved.current = { index, notice: `${isNew ? "Added" : "Changed"} ${competitor.name}` };
    setOpened(null);
  };

  const handleClosed = () => {
    if (saved.current === null) {
      return;
    }

    const { index, notice: done } = saved.current;
    saved.current = null;
    setNotice(done);

    if (document.activeElement === document.body) {
      const edits = groupRef.current?.querySelectorAll<HTMLButtonElement>("[data-edit]");
      edits?.[index]?.focus({ preventScroll: true });
    }
  };

  const handleRemove = (index: number) => {
    setNotice(`Removed ${competitors[index]?.name ?? ""}`);
    change({ competitors: competitors.toSpliced(index, 1) });
  };

  return (
    <LabeledGroup label="Competitors" ref={groupRef}>
      {isReadOnly && competitors.length === 0 ? (
        <Text className="text-fg-muted">No competitors yet.</Text>
      ) : null}
      {competitors.length === 0 ? null : (
        <CompetitorList
          canSearch={canSearch}
          competitors={competitors}
          isReadOnly={isReadOnly}
          onEdit={(index) => open(competitors[index] ?? null)}
          onLastRemoved={() => addRef.current?.focus()}
          onRemove={handleRemove}
          organizationId={organizationId}
          product={product}
          xHandlesNotFound={xHandlesNotFound}
        />
      )}
      {isReadOnly ? null : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            aria-describedby={isFull ? limitId : undefined}
            color="neutral"
            onClick={() => {
              if (!isFull) {
                open(null);
              }
            }}
            ref={addRef}
            softDisabled={isFull}
            variant="outline"
          >
            <PlusIcon />
            Add competitor
          </Button>
          {isFull ? (
            <Text className="text-dense/4.5 text-fg-muted" id={limitId}>
              {limitNotice(MAX_ITEMS)}
            </Text>
          ) : null}
        </div>
      )}
      <Text className="sr-only" role="status">
        {notice}
      </Text>
      <Presence>
        {opened === null ? null : (
          <CompetitorDialog
            canSearch={canSearch}
            key={opened.id}
            onClose={() => setOpened(null)}
            onClosed={handleClosed}
            onSave={handleSave}
            organizationId={organizationId}
            others={competitors.filter((_competitor, index) => index !== editedIndex)}
            own={product}
            stored={competitors[editedIndex] ?? opened.stored}
          />
        )}
      </Presence>
    </LabeledGroup>
  );
}
