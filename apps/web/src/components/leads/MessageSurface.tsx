import { cn } from "@huglead/ui";
import type { ReactNode } from "react";

export type MessageTone = "accent" | "neutral";

interface MessageSurfaceProps {
  children: ReactNode;
  tone?: MessageTone;
}

export function MessageSurface({ children, tone = "neutral" }: Readonly<MessageSurfaceProps>) {
  return (
    <div
      className={cn(
        "rounded-card px-3.5 py-3",
        tone === "accent" ? "bg-accent-wash" : "bg-bg-elevated inset-ring inset-ring-border",
      )}
    >
      {children}
    </div>
  );
}
