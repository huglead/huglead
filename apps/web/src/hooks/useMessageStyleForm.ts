"use client";

import { routes } from "@huglead/shared/constants";
import type { MessageMode, MessageStyleDto } from "@huglead/shared/dtos";
import type { SaveMessageStyleBody } from "@huglead/shared/validators";
import { useState } from "react";
import { getErrorMessage } from "../lib/api-response";
import { autosaveWait } from "../lib/autosave";
import {
  isBlankTemplate,
  isStoredTemplate,
  MessageStyleFormSchema,
  savedStyle,
  savedTemplate,
  type TemplateDraft,
} from "../lib/message-style";
import { useActiveOrganization } from "../providers/ActiveOrganizationProvider";
import { checkWithSchema, useAutosave, type Autosave } from "./useAutosave";
import { SAVE_FAILED_TEXTS } from "./useProductForm";
import { useSaveMessageStyle } from "./useSaveMessageStyle";

type MessageStyleField = "mode" | keyof TemplateDraft;

type FieldSave = Pick<Autosave<SaveMessageStyleBody>, "area" | "error" | "retry" | "status">;

export interface MessageStyleForm {
  // The choice, the subject and the template are one field: they are saved as one, on leaving all.
  autosave: Pick<Autosave<SaveMessageStyleBody>, "area" | "flush" | "status">;
  changeTemplate: (changes: Partial<TemplateDraft>) => void;
  chooseMode: (mode: MessageMode) => void;
  // Whether the user has left a template that can't be saved.
  isProblemShown: boolean;
  mode: MessageMode;
  // How the save goes shows only at the field that was changed last.
  saveOf: (field: MessageStyleField) => FieldSave;
  template: TemplateDraft;
}

export function useMessageStyleForm(
  organizationId: string,
  style: MessageStyleDto,
): MessageStyleForm {
  const { slug } = useActiveOrganization();
  const { mutateAsync: saveStyle } = useSaveMessageStyle(organizationId);
  // The template while it is not what is to be saved: left for the AI choice, or still blank.
  const [asideTemplate, setAsideTemplate] = useState<TemplateDraft | null>(null);
  const [isBlankOpen, setIsBlankOpen] = useState(false);
  const [lastChanged, setLastChanged] = useState<MessageStyleField>("mode");
  const autosave = useAutosave<SaveMessageStyleBody>({
    failureText: (err) => getErrorMessage(err, "Couldn't save this.", SAVE_FAILED_TEXTS),
    page: { href: routes.organizationMessages(slug), name: "Messages" },
    save: async (changed) => savedStyle(await saveStyle(changed)),
    savedValue: savedStyle(style),
    scope: `message-style:${organizationId}`,
    validate: (typed) => checkWithSchema(MessageStyleFormSchema, typed),
    // Every unsent lead gets a saved template at once, so none is saved while it is being typed.
    waitMs: autosaveWait.leaving,
  });
  const { area, change, error, retry, status, value } = autosave;
  const template =
    value.mode === "template"
      ? { subject: value.subject ?? "", text: value.text }
      : (asideTemplate ?? savedTemplate(style));

  const setTemplate = (next: TemplateDraft, waitMs: number | null) => {
    // Nobody would get a message from a blank one, so the AI choice stays until something is typed.
    const isKeptAside = isBlankTemplate(next) && style.mode === "ai";

    setAsideTemplate(next);
    setIsBlankOpen(isKeptAside);
    change(isKeptAside ? { mode: "ai" } : { mode: "template", ...next }, waitMs);
  };

  return {
    autosave,
    changeTemplate: (changes) => {
      setLastChanged(changes.subject === undefined ? "text" : "subject");
      setTemplate({ ...template, ...changes }, autosaveWait.leaving);
    },
    chooseMode: (mode) => {
      setLastChanged("mode");

      if (mode === "template") {
        // One that isn't stored yet may be unfinished, and waits like any text.
        setTemplate(
          template,
          isStoredTemplate(template, style) ? autosaveWait.choice : autosaveWait.leaving,
        );
      } else {
        setAsideTemplate(template);
        setIsBlankOpen(false);
        change({ mode }, autosaveWait.choice);
      }
    },
    isProblemShown: error !== null && retry === null,
    mode: isBlankOpen ? "template" : value.mode,
    saveOf: (field) =>
      field === lastChanged
        ? { area, error: retry === null ? null : error, retry, status }
        : { area, error: null, retry: null, status: "idle" },
    template,
  };
}
