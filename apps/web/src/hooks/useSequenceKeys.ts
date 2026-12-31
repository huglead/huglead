"use client";

import { entryOf } from "@huglead/shared/sequence";
import { useEffect, type RefObject } from "react";
import { addButton, isTextField, stepIdAt } from "../lib/sequence-focus";
import type { SequenceDesk } from "./useSequenceDesk";

interface UseSequenceKeysOptions {
  chosenId: string | null;
  desk: SequenceDesk;
  isOff: boolean;
  rootRef: RefObject<HTMLElement | null>;
}

export function useSequenceKeys({
  chosenId,
  desk,
  isOff,
  rootRef,
}: Readonly<UseSequenceKeysOptions>): void {
  useEffect(() => {
    if (isOff) {
      return undefined;
    }

    const deleteAt = (target: EventTarget | null): boolean => {
      const entry = entryOf(desk.steps(), stepIdAt(target) ?? chosenId ?? "");

      if (entry === null) {
        return false;
      }

      desk.deleteStep(entry.step.id);
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          addButton(`${entry.line}/${String(entry.index)}`)?.focus({ preventScroll: true });
        }
      });

      return true;
    };

    const handleKey = (event: KeyboardEvent) => {
      const { altKey, ctrlKey, key, metaKey, shiftKey, target } = event;
      const isOnCanvas =
        target === document.body ||
        (target instanceof Node && rootRef.current?.contains(target) === true);

      if (event.defaultPrevented || isTextField(target) || altKey) {
        return;
      }

      if (ctrlKey || metaKey) {
        if (key.toLowerCase() === "z") {
          event.preventDefault();
          (shiftKey ? desk.redo : desk.undo)();
        }
      } else if ((key === "Delete" || key === "Backspace") && isOnCanvas && deleteAt(target)) {
        event.preventDefault();
      }
    };

    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [chosenId, desk, isOff, rootRef]);
}
