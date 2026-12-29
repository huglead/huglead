"use client";

import type { MessageMode, MessageStyleDto } from "@huglead/shared/dtos";
import { useState } from "react";
import { getErrorMessage } from "../lib/api-response";
import { autosaveWait } from "../lib/autosave";
import {
  editedParts,
  isBlankTemplate,
  mergedStyle,
  rebasedStyle,
  shownTemplate,
  storedStyle,
  styleChanges,
  type StyleDraft,
  type TemplateDraft,
} from "../lib/message-style";
import { useAutosave, type Autosave, type UseAutosaveInput } from "./useAutosave";
import type { CampaignMessages } from "./useMessageStyle";
import { SAVE_FAILED_TEXTS } from "./useProductForm";
import { useSaveMessageStyle } from "./useSaveMessageStyle";

type MessageStyleField = "mode" | keyof TemplateDraft;

type FieldSave = Pick<Autosave<StyleDraft>, "area" | "error" | "retry" | "status">;

export interface MessageStyleForm {
  autosave: Pick<Autosave<StyleDraft>, "area" | "flush" | "status">;
  changeTemplate: (changes: Partial<TemplateDraft>) => void;
  chooseMode: (mode: MessageMode) => void;
  isProblemShown: boolean;
  mode: MessageMode;
  saveOf: (field: MessageStyleField) => FieldSave;
  template: TemplateDraft;
}

interface UseMessageStyleFormOptions
  extends CampaignMessages, Pick<UseAutosaveInput<StyleDraft>, "page"> {
  style: MessageStyleDto;
}

export function useMessageStyleForm({
  campaignId,
  organizationId,
  page,
  style,
}: Readonly<UseMessageStyleFormOptions>): MessageStyleForm {
  const { mutateAsync: saveStyle } = useSaveMessageStyle({ campaignId, organizationId });
  const [aside, setAside] = useState<Partial<TemplateDraft>>({});
  const [isBlankOpen, setIsBlankOpen] = useState(false);
  const [lastChanged, setLastChanged] = useState<MessageStyleField>("mode");
  const autosave = useAutosave<StyleDraft>({
    failureText: (err) => getErrorMessage(err, "Couldn't save this.", SAVE_FAILED_TEXTS),
    merge: mergedStyle,
    page,
    rebase: rebasedStyle,
    save: async (typed, toStore) => {
      const answer = await saveStyle((known) => {
        const stored = storedStyle(known);
        const next = toStore === null ? typed : toStore(stored);

        return next === null ? null : styleChanges(next, stored);
      });

      return storedStyle(answer);
    },
    savedValue: storedStyle(style),
    scope: `message-style:${campaignId}`,
    waitMs: autosaveWait.leaving,
  });
  const { area, before, change, error, retry, saved, status, value } = autosave;
  const { mode, ...typed } = value;
  const written = mode === "template" ? typed : aside;
  const template = shownTemplate(saved, written);
  const unsent = editedParts(saved, aside);
  const unsentCount = Object.keys(unsent).length;

  if (!isBlankOpen && unsentCount < Object.keys(aside).length) {
    setAside(unsent);
  }

  const setTemplate = (next: Partial<TemplateDraft>, waitMs: number | null) => {
    const isKeptAside = saved.mode === "ai" && isBlankTemplate(shownTemplate(saved, next));

    setAside(isKeptAside ? next : {});
    setIsBlankOpen(isKeptAside);
    change(isKeptAside ? { mode: "ai" } : { ...next, mode: "template" }, waitMs);
  };

  return {
    autosave,
    changeTemplate: (changes) => {
      setLastChanged(changes.subject === undefined ? "text" : "subject");
      setTemplate({ ...written, ...changes }, autosaveWait.leaving);
    },
    chooseMode: (chosen) => {
      setLastChanged("mode");

      if (chosen === "template") {
        setTemplate(unsent, unsentCount === 0 ? autosaveWait.choice : autosaveWait.leaving);
      } else {
        setAside(mode === "template" ? editedParts(before, typed) : unsent);
        setIsBlankOpen(false);
        change({ mode: chosen }, autosaveWait.choice);
      }
    },
    isProblemShown: error !== null && retry === null,
    mode: isBlankOpen ? "template" : mode,
    saveOf: (field) =>
      field === lastChanged
        ? { area, error: retry === null ? null : error, retry, status }
        : { area, error: null, retry: null, status: "idle" },
    template,
  };
}
