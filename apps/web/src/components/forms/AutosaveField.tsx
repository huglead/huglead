"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";
import type { Autosave } from "../../hooks/useAutosave";
import { autosaveWait } from "../../lib/autosave";
import { AutosaveRetry } from "./AutosaveRetry";
import { AutosaveStatus } from "./AutosaveStatus";

// What a field shows about its own save, and `ref` for the control that takes the focus.
export interface AutosaveSlots {
  error?: string;
  // Only for a save that failed. Without it, `error` says what is wrong with the value.
  errorAction?: ReactNode;
  ref?: (control: HTMLElement | null) => void;
  status?: ReactNode;
}

interface AutosaveFieldProps {
  autosave: Pick<Autosave<unknown>, "area" | "error" | "retry" | "status">;
  children: (slots: AutosaveSlots) => ReactNode;
}

// Saves a field when the user leaves it.
export function AutosaveField({ autosave, children }: Readonly<AutosaveFieldProps>) {
  const { area, error, status } = autosave;
  const controlRef = useRef<HTMLElement>(null);

  return (
    <div {...area}>
      {children({
        error: error ?? undefined,
        errorAction:
          autosave.retry === null ? undefined : (
            <AutosaveRetry autosave={autosave} fieldRef={controlRef} />
          ),
        ref: (control) => {
          controlRef.current = control;
        },
        status: <AutosaveStatus status={status} />,
      })}
    </div>
  );
}

export function savesOnEnter({ flush }: Pick<Autosave<unknown>, "flush">) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      flush();
    }
  };
}

// For a `TextListField`: it saves after a row is added, removed or left.
export function autosavedRows({ change, flush, value }: Autosave<string[]>) {
  return {
    items: value,
    onChange: (items: string[]) => change(items),
    onLeaveRow: flush,
    onRemove: (items: string[]) => change(items, autosaveWait.choice),
  };
}
