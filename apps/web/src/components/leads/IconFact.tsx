import { ActionHint } from "@huglead/ui";
import type { ComponentType, ReactNode } from "react";

interface IconFactProps {
  children: ReactNode;
  icon: ComponentType<{ className?: string }>;
  label: string;
}

export function IconFact({ children, icon: Icon, label }: Readonly<IconFactProps>) {
  return (
    <div className="flex items-start gap-2.5 text-sm/5">
      <dt className="flex h-5 shrink-0 items-center text-fg-muted">
        <ActionHint hint={label}>
          <Icon className="size-4" />
          <span className="sr-only">{label}</span>
        </ActionHint>
      </dt>
      <dd className="min-w-0 wrap-anywhere text-fg">{children}</dd>
    </div>
  );
}
