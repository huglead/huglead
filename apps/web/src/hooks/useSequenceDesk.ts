"use client";

import { time } from "@huglead/shared/constants";
import type { SequenceDto, SequenceStep, SequenceStepType } from "@huglead/shared/dtos";
import {
  duplicateStep,
  entryOf,
  hasSettings,
  insertStep,
  isLocked,
  removeStep,
  sequenceStepDefinitions,
  updateStep,
  type LockedSteps,
  type SequencePlace,
  type SequenceStepSettings,
} from "@huglead/shared/sequence";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useStore } from "zustand";
import { SequenceSaver, type SequenceDraft } from "../lib/sequence-saving";
import { deletedText } from "../lib/sequence-words";
import { useApiClient } from "../providers/ApiClientProvider";
import { useSaveSequence } from "./useSaveSequence";
import { sequenceQuery, type CampaignOfSequence } from "./useSequence";

const NOTICE_MS = 8 * time.ONE_SECOND;

type Notices = Set<number | string>;

function dismissAll(notices: Notices): void {
  notices.forEach((notice) => toast.dismiss(notice));
  notices.clear();
}

export interface SequenceDesk {
  addStep: (place: SequencePlace, type: SequenceStepType) => string;
  changeStep: (id: string, settings: SequenceStepSettings, field?: string) => void;
  choose: (id: string | null) => void;
  deleteStep: (id: string) => void;
  duplicate: (id: string) => void;
  leaveField: () => void;
  locked: () => LockedSteps;
  move: (steps: readonly SequenceStep[]) => void;
  redo: () => void;
  saved: () => Promise<number | null>;
  steps: () => readonly SequenceStep[];
  undo: () => void;
}

interface UseSequenceDeskOptions extends CampaignOfSequence {
  sequence: SequenceDto;
}

interface UseSequenceDeskResult {
  addedId: string | null;
  chosenId: string | null;
  desk: SequenceDesk;
  draft: SequenceDraft;
}

export function useSequenceDesk({
  campaignId,
  organizationId,
  sequence,
}: UseSequenceDeskOptions): UseSequenceDeskResult {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const { mutateAsync: save } = useSaveSequence({ campaignId, organizationId });
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);
  const [notices] = useState<Notices>(() => new Set());

  const [saver] = useState(
    () =>
      new SequenceSaver(sequence, {
        loadNewest: () =>
          queryClient.fetchQuery(sequenceQuery(apiClient, { campaignId, organizationId })),
        onFailed: (retry) => {
          dismissAll(notices);
          notices.add(
            toast.error("Couldn't save. Try again.", {
              action: { label: "Retry", onClick: retry },
              duration: NOTICE_MS,
            }),
          );
        },
        onNewer: () => dismissAll(notices),
        onOutdated: (text) => {
          dismissAll(notices);
          toast.error(text);
        },
        save,
      }),
  );
  const draft = useStore(saver.store);

  useEffect(() => saver.open(), [saver]);

  useEffect(() => saver.receive(sequence), [saver, sequence]);

  useEffect(() => {
    const { queryKey } = sequenceQuery(apiClient, { campaignId, organizationId });

    return () => {
      const newest = queryClient.getQueryData(queryKey);

      if (newest != null && newest.status !== "draft" && !newest.isEditing) {
        dismissAll(notices);
      }
    };
  }, [apiClient, campaignId, notices, organizationId, queryClient]);

  const desk = useMemo<SequenceDesk>(() => {
    const locked = () => saver.store.getState().locked;
    const steps = () => saver.store.getState().steps;
    const change = (next: readonly SequenceStep[], field?: string) => {
      dismissAll(notices);
      setAddedId(null);
      saver.change(next, field);
    };
    const choose = (id: string | null) => {
      const entry = id === null ? null : entryOf(steps(), id);
      setChosenId(entry !== null && hasSettings(entry.step.type) ? id : null);
    };
    const show = (id: string) => {
      setAddedId(id);
      choose(id);
    };
    const undo = () => {
      dismissAll(notices);
      saver.undo();
    };

    return {
      addStep: (place, type) => {
        const added = insertStep(steps(), place, type);
        change(added.steps);
        show(added.id);
        return added.id;
      },
      changeStep: (id, settings, field) => {
        change(
          updateStep(steps(), id, settings),
          field === undefined ? undefined : `${id}/${field}`,
        );
      },
      choose,
      deleteStep: (id) => {
        const entry = entryOf(steps(), id);

        if (entry === null || isLocked(locked(), id)) {
          return;
        }

        const { count, steps: left } = removeStep(steps(), entry);
        change(left);
        notices.add(
          toast.success(deletedText(sequenceStepDefinitions[entry.step.type].name, count), {
            action: { label: "Undo", onClick: undo },
            duration: NOTICE_MS,
          }),
        );
      },
      duplicate: (id) => {
        const entry = entryOf(steps(), id);

        if (entry !== null) {
          const added = duplicateStep(steps(), entry);
          change(added.steps);
          show(added.id);
        }
      },
      leaveField: () => saver.flush(),
      locked,
      move: change,
      redo: () => {
        dismissAll(notices);
        saver.redo();
      },
      saved: async () => {
        dismissAll(notices);
        return saver.savedVersion();
      },
      steps,
      undo,
    };
  }, [notices, saver]);

  if (chosenId !== null && entryOf(draft.steps, chosenId) === null) {
    setChosenId(null);
  }

  return { addedId, chosenId, desk, draft };
}
