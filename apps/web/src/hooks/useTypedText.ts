"use client";

import { usePresence } from "@huglead/ui";
import { useEffect, useEffectEvent, useState } from "react";
import { addTypedValues, type ValueLimits } from "../lib/typed-values";
import { trackSave } from "../lib/unsaved-changes";
import type { Autosave } from "./useAutosave";
import { useUnsavedChanges } from "./useUnsavedChanges";

interface TypedText {
  setText: (text: string) => void;
  text: string;
}

// What is typed next to a list that saves itself. It is no value yet, so it is never saved while it
// is being typed. `ChipField` adds it when the user leaves the field, and this when they leave the
// page. Text that can't be added is asked about.
export function useTypedText(
  {
    change,
    error,
    finish,
    value,
  }: Pick<Autosave<string[]>, "change" | "error" | "finish" | "value">,
  limits: Readonly<ValueLimits>,
): TypedText {
  const [text, setText] = useState("");
  const { exiting } = usePresence();
  const { added, rest, values } = addTypedValues(value, text, limits);
  const isAddable = added.length > 0;

  useUnsavedChanges(rest !== "");

  const save = useEffectEvent(() => {
    change(values);
    setText(rest);
    return finish();
  });

  // Whoever was asked, and left, has given up what is not saved.
  const leavePage = useEffectEvent(() => {
    if (isAddable && rest === "" && error === null) {
      void save();
    }
  });

  useEffect(() => (isAddable ? trackSave(() => save()) : undefined), [isAddable]);

  useEffect(() => (exiting ? undefined : () => leavePage()), [exiting]);

  return { setText, text };
}
