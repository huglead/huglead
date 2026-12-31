"use client";

import { ActionHint, cn } from "@huglead/ui";
import { useTruncatedText } from "../hooks/useTruncatedText";
import { ListHintTrigger, type ListHintHandle } from "./ListHint";

interface TruncatedLineProps {
  className?: string;
  hint?: string;
  lines?: 1 | 2;
  text: string;
}

interface TruncatedListLineProps {
  className?: string;
  clamp?: boolean;
  handle: ListHintHandle;
  hint?: string;
  text: string;
  wrapperClassName?: string;
}

export function TruncatedLine({ className, hint, lines = 1, text }: Readonly<TruncatedLineProps>) {
  const { ref, truncated } = useTruncatedText<HTMLSpanElement>(text);

  return (
    <ActionHint className="flex min-w-0" focusable hint={truncated ? (hint ?? text) : null}>
      <span
        className={cn("min-w-0", lines === 1 ? "truncate" : "line-clamp-2", className)}
        data-truncates={lines === 1 ? "" : "lines"}
        ref={ref}
      >
        {text}
      </span>
    </ActionHint>
  );
}

export function TruncatedListLine({
  className,
  clamp = false,
  handle,
  hint,
  text,
  wrapperClassName,
}: Readonly<TruncatedListLineProps>) {
  return (
    <span className={cn("flex min-w-0", wrapperClassName)}>
      <ListHintTrigger className="min-w-0" handle={handle} hint={hint ?? text}>
        <span
          className={cn("min-w-0", clamp ? "line-clamp-1 break-all" : "truncate", className)}
          data-truncates={clamp ? "lines" : ""}
        >
          {text}
        </span>
      </ListHintTrigger>
    </span>
  );
}
