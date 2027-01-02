"use client";

import { cn } from "@huglead/ui";
import { useState } from "react";

interface EmailFrameProps {
  className?: string;
  isSmall?: boolean;
  page: string;
}

interface FramePage {
  id: number;
  page: string;
}

export function EmailFrame({ className, isSmall = false, page }: Readonly<EmailFrameProps>) {
  const [shown, setShown] = useState<FramePage>({ id: 0, page });
  const [next, setNext] = useState<FramePage | null>(null);

  if (page !== (next ?? shown).page) {
    setNext({ id: (next ?? shown).id + 1, page });
  }

  return (
    <div className={cn("relative overflow-hidden bg-white", className)}>
      {[shown, next].map((frame) =>
        frame === null ? null : (
          <iframe
            className={cn(
              "absolute top-0 left-0 border-0 bg-white",
              isSmall ? "size-[160%] origin-top-left scale-[0.625]" : "size-full",
              frame === shown ? "" : "opacity-0",
            )}
            key={frame.id}
            onLoad={() => {
              setShown(frame);
              setNext((latest) => (latest === frame ? null : latest));
            }}
            sandbox=""
            srcDoc={frame.page}
            tabIndex={-1}
            title="Preview"
          />
        ),
      )}
    </div>
  );
}
