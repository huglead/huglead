"use client";

import type { NewsStoryDto } from "@huglead/shared/dtos";
import { cn } from "@huglead/ui";
import Image from "next/image";
import { useState } from "react";

interface StoryPhotoProps {
  className: string;
  loading: "eager" | "lazy";
  small?: boolean;
  story: Pick<NewsStoryDto, "isPhotoPending" | "photoUrl" | "publisher">;
}

export function StoryPhoto({
  className,
  loading,
  small = false,
  story: { isPhotoPending, photoUrl, publisher },
}: Readonly<StoryPhotoProps>) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  if (photoUrl !== null && photoUrl !== failedUrl) {
    return (
      <Image
        alt=""
        className={cn("w-full bg-skeleton object-cover", className)}
        height={675}
        loading={loading}
        onError={() => setFailedUrl(photoUrl)}
        referrerPolicy="no-referrer"
        src={photoUrl}
        unoptimized
        width={1200}
      />
    );
  }

  if (isPhotoPending) {
    return <span aria-hidden="true" className={cn("skeleton", className)} />;
  }

  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid place-items-center bg-accent-tint text-center text-heading-20 font-semibold",
        "text-balance wrap-anywhere text-accent-ink shadow-panel",
        small ? "" : "p-5",
        className,
      )}
    >
      {small ? null : publisher}
    </span>
  );
}
