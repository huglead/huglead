"use client";

import { Button, cn } from "@huglead/ui";
import { type MouseEvent, useState } from "react";
import { flushSync } from "react-dom";
import { useFoldedText } from "../../hooks/useFoldedText";

interface ExpandableTextProps {
  className?: string;
  lines: number;
  name: string;
  text: string;
}

const MORE = "\u2026 more";

export function ExpandableText({ className, lines, name, text }: Readonly<ExpandableTextProps>) {
  const [isWhole, setIsWhole] = useState(false);
  const { folded, ref } = useFoldedText({ lines, text, toggle: MORE });

  const toggle = ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
    flushSync(() => setIsWhole(!isWhole));

    if (isWhole) {
      currentTarget.scrollIntoView({ block: "nearest" });
    }
  };

  return (
    <div
      className={cn("relative text-sm/5 wrap-anywhere whitespace-pre-line text-fg-soft", className)}
      dir="auto"
      ref={ref}
    >
      {folded.isCut && isWhole ? text.trim() : folded.text}
      {folded.isCut ? (
        <>
          {" "}
          <Button
            aria-expanded={isWhole}
            aria-label={`Show ${isWhole ? "less" : "more"} of the ${name}`}
            className="whitespace-nowrap"
            onClick={toggle}
            variant="inline"
          >
            {isWhole ? "less" : MORE}
          </Button>
        </>
      ) : null}
    </div>
  );
}
