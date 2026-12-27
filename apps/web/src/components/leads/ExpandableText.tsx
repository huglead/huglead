"use client";

import { Button, cn, Text } from "@huglead/ui";
import { useState } from "react";
import { useTruncatedText } from "../../hooks/useTruncatedText";

interface ExpandableTextProps {
  className?: string;
  lines: 2 | 4;
  text: string;
  toggle: "See" | "Show";
}

const clampClasses: Record<ExpandableTextProps["lines"], string> = {
  2: cn("line-clamp-2"),
  4: cn("line-clamp-4"),
};

export function ExpandableText({ className, lines, text, toggle }: Readonly<ExpandableTextProps>) {
  const [expanded, setExpanded] = useState(false);
  const { ref, truncated } = useTruncatedText<HTMLDivElement>(text, expanded);

  return (
    <div className={className} ref={ref}>
      <Text
        className={cn(
          "wrap-anywhere whitespace-pre-line text-fg-soft",
          expanded ? "" : clampClasses[lines],
        )}
        data-truncates="lines"
      >
        {text}
      </Text>
      {truncated ? (
        <Button
          aria-expanded={expanded}
          className="mt-1"
          onClick={() => setExpanded(!expanded)}
          size="sm"
          variant="link"
        >
          {toggle} {expanded ? "less" : "more"}
        </Button>
      ) : null}
    </div>
  );
}
