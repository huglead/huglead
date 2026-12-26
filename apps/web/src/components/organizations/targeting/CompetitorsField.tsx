"use client";

import { PlusIcon } from "@heroicons/react/24/outline";
import { productLimits } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import { Button, Presence, Text } from "@huglead/ui";
import { useId, useRef, useState } from "react";
import type { TargetingForm } from "../../../hooks/useTargetingDraft";
import type { Competitor } from "../../../lib/competitors";
import { limitNotice } from "../../../lib/typed-values";
import { LabeledGroup } from "../../forms/LabeledGroup";
import { CompetitorDialog } from "./CompetitorDialog";
import { CompetitorList } from "./CompetitorList";

const { MAX_ITEMS } = productLimits.competitors;

interface CompetitorsFieldProps {
  canSearch?: boolean;
  organizationId: string;
  product: ProductDto | null;
  targeting: TargetingForm;
}

export function CompetitorsField({
  canSearch = true,
  organizationId,
  product,
  targeting,
}: Readonly<CompetitorsFieldProps>) {
  const { change, isReadOnly, values } = targeting;
  const { competitors } = values;
  const limitId = useId();
  const addRef = useRef<HTMLButtonElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const lastId = useRef(0);
  const saved = useRef<{ index: number; notice: string } | null>(null);
  const [opened, setOpened] = useState<{ id: number; index: number } | null>(null);
  const [notice, setNotice] = useState("");
  const isFull = competitors.length >= MAX_ITEMS;

  // A dialog that is still closing never passes its text on to the next one.
  const open = (index: number) => setOpened({ id: (lastId.current += 1), index });

  const handleSave = (index: number, competitor: Competitor) => {
    const isNew = index >= competitors.length;
    change({ competitors: competitors.toSpliced(index, 1, competitor) });
    saved.current = { index, notice: `${isNew ? "Added" : "Changed"} ${competitor.name}` };
    setOpened(null);
  };

  // Outside the open dialog nothing is announced or takes the focus, so both wait for its end.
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
          competitors={competitors}
          isReadOnly={isReadOnly}
          onEdit={open}
          onLastRemoved={() => addRef.current?.focus()}
          onRemove={handleRemove}
          product={product}
        />
      )}
      {isReadOnly ? null : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            aria-describedby={isFull ? limitId : undefined}
            color="neutral"
            onClick={() => {
              if (!isFull) {
                open(competitors.length);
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
            onSave={(competitor) => handleSave(opened.index, competitor)}
            organizationId={organizationId}
            others={competitors.toSpliced(opened.index, 1)}
            own={product}
            stored={competitors[opened.index] ?? null}
          />
        )}
      </Presence>
    </LabeledGroup>
  );
}
