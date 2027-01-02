import { GlobeAltIcon } from "@heroicons/react/24/outline";
import type { DomainDto } from "@huglead/shared/dtos";
import { cn, Text } from "@huglead/ui";
import type { ReactNode } from "react";
import { domainRowView } from "../../../lib/domains";

interface DomainRowProps {
  action: ReactNode;
  domain: DomainDto;
}

export function DomainRow({ action, domain }: Readonly<DomainRowProps>) {
  const { status, title } = domainRowView(domain);

  return (
    <li className="flex items-center gap-3 sm:gap-3.25">
      <span
        className={cn(
          "flex size-9.5 shrink-0 items-center justify-center rounded-note inset-ring",
          "inset-ring-border",
        )}
      >
        <GlobeAltIcon className="size-4.75 text-fg-soft" />
      </span>

      <div aria-live="polite" className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Text className="text-row/5 font-medium wrap-anywhere">{title}</Text>
        {status === null ? null : <Text className="text-label/5 text-fg-muted">{status}</Text>}
      </div>

      {action}
    </li>
  );
}
