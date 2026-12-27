"use client";

import { BuildingOffice2Icon } from "@heroicons/react/24/outline";
import type { LeadHeadDto } from "@huglead/shared/dtos";
import { cn } from "@huglead/ui";
import { useState } from "react";
import { AccountAvatar } from "../account/AccountAvatar";
import { OrganizationTile } from "../OrganizationTile";

interface LeadPhotoProps {
  className: string;
  lead: Pick<LeadHeadDto, "companyLogoUrl" | "hasPerson" | "name" | "photoUrl">;
}

export function LeadPhoto({ className, lead }: Readonly<LeadPhotoProps>) {
  const { companyLogoUrl, hasPerson, name, photoUrl } = lead;
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);

  if (!hasPerson) {
    return companyLogoUrl === null ? (
      <span
        aria-hidden="true"
        className={cn(
          "grid shrink-0 place-items-center rounded-[28%] bg-bg-chip text-fg-soft",
          className,
        )}
      >
        <BuildingOffice2Icon className="size-1/2" />
      </span>
    ) : (
      <OrganizationTile className={className} logoUrl={companyLogoUrl} name={name} />
    );
  }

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
