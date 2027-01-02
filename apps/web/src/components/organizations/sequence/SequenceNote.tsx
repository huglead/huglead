import { cn, Text } from "@huglead/ui";
import type { ComponentType, ReactNode } from "react";

const TONES = {
  accent: cn("bg-accent-wash text-accent-ink"),
  danger: cn("bg-danger-note text-danger-ink"),
  warning: cn("bg-warning-note text-warning-ink"),
};

interface SequenceNoteProps {
  action?: ReactNode;
  children: ReactNode;
  icon: ComponentType<{ className?: string }>;
  tone: keyof typeof TONES;
}

export function SequenceNote({
  action = null,
  children,
  icon: Icon,
  tone,
}: Readonly<SequenceNoteProps>) {
  return (
    <div
      className={cn(
        "flex min-h-12 flex-wrap items-center gap-x-2.75 gap-y-2.5 py-2 pr-3 pl-5",
        "not-first:border-t not-first:border-current/14",
        TONES[tone],
      )}
      role="note"
    >
      <Icon className="size-4.75 shrink-0" />
      <Text className="min-w-0 flex-1 font-medium text-current">{children}</Text>
      {action}
    </div>
  );
}
