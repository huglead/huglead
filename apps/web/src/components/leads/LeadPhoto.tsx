"use client";

import type { LeadHeadDto } from "@huglead/shared/dtos";
import { useState } from "react";
import { AccountAvatar } from "../account/AccountAvatar";

interface LeadPhotoProps {
  className: string;
  lead: Pick<LeadHeadDto, "name" | "photoUrl">;
}

export function LeadPhoto({ className, lead }: Readonly<LeadPhotoProps>) {
  const { name, photoUrl } = lead;
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);

  return (
    <AccountAvatar
      className={className}
      decorative
      image={photoUrl === brokenUrl ? null : photoUrl}
      name={name}
      onError={() => {
        setBrokenUrl(photoUrl);
      }}
      shape="round"
    />
  );
}
