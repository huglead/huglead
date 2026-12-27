"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";
import type { Autosave } from "../../hooks/useAutosave";
import { autosaveWait } from "../../lib/autosave";
import { AutosaveRetry } from "./AutosaveRetry";
import { AutosaveStatus } from "./AutosaveStatus";

export interface AutosaveSlots {
  error?: string;
  errorAction?: ReactNode;
  ref?: (control: HTMLElement | null) => void;
  status?: ReactNode;
}

interface AutosaveFieldProps {
  autosave: Pick<Autosave<unknown>, "area" | "error" | "retry" | "status">;
  children: (slots: AutosaveSlots) => ReactNode;
}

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

export function autosavedRows({ change, flush, value }: Autosave<string[]>) {
  return {
    items: value,
    onChange: (items: string[]) => change(items),
    onLeaveRow: flush,
    onRemove: (items: string[]) => change(items, autosaveWait.choice),
  };
}
