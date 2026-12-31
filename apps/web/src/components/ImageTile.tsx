"use client";

import { cn } from "@huglead/ui";
import Image from "next/image";
import { useState } from "react";
import { firstLetterOf } from "../lib/initials";

interface ImageTileProps {
  className?: string;
  name: string;
  onError?: () => void;
  src: string | null;
}

export function ImageTile({ className, name, onError, src }: Readonly<ImageTileProps>) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const tileClassName = cn(
    "size-7 shrink-0 rounded-[28%] outline -outline-offset-1 outline-border-sky",
    className,
  );

  if (src !== null && src !== failedSrc) {
    return (
      <Image
        alt=""
        className={cn(tileClassName, "bg-white object-contain")}
        height={64}
        onError={() => {
          setFailedSrc(src);
          onError?.();
        }}
        referrerPolicy="no-referrer"
        src={src}
        unoptimized
        width={64}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-grid place-items-center bg-bg-chip text-dense font-semibold text-fg-soft",
        tileClassName,
      )}
    >
      <span className="[text-box:trim-both_cap_alphabetic]">{firstLetterOf(name)}</span>
    </span>
  );
}
