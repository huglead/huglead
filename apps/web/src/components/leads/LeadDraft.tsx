"use client";

import type { LeadDraftState } from "@huglead/shared/dtos";
import { Button, Text } from "@huglead/ui";
import type { ReactNode } from "react";
import { LoadingRing } from "../LoadingRing";
import { MessageSurface } from "./MessageSurface";

const DRAFT_NOTES: Record<LeadDraftState, string> = {
  drafting: "Drafting a reply…",
  failed: "We couldn't write this reply.",
  limit_reached: "You've reached this month's limit for new messages.",
};

interface LeadDraftProps {
  children?: ReactNode;
  onRetry: () => void;
  state: LeadDraftState;
}

export function LeadDraft({ children, onRetry, state }: Readonly<LeadDraftProps>) {
  return (
    <>
      <MessageSurface>
        <div className="flex items-center gap-2.5" role="status">
          {state === "drafting" ? <LoadingRing size="sm" /> : null}
          <Text className="text-fg-soft">{DRAFT_NOTES[state]}</Text>
        </div>
      </MessageSurface>
      {state === "drafting" ? null : (
        <div className="mt-3 flex flex-wrap items-center gap-2 empty:hidden">
          {state === "failed" ? (
            <Button color="neutral" onClick={onRetry} variant="outline">
              Try again
            </Button>
          ) : null}
          {children}
        </div>
      )}
    </>
  );
}
