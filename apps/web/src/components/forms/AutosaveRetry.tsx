"use client";

import { Button } from "@huglead/ui";
import type { RefObject } from "react";
import type { Autosave } from "../../hooks/useAutosave";

interface AutosaveRetryProps {
  autosave: Pick<Autosave<unknown>, "retry">;
  fieldRef: RefObject<HTMLElement | null>;
}

export function AutosaveRetry({ autosave: { retry }, fieldRef }: Readonly<AutosaveRetryProps>) {
  if (retry === null) {
    return null;
  }

  const handleClick = () => {
    fieldRef.current?.focus();
    retry();
  };

  return (
    <Button onClick={handleClick} size="sm" variant="link">
      Try again
    </Button>
  );
}
