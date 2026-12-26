import type { ReactNode } from "react";

interface MessageSurfaceProps {
  children: ReactNode;
}

export function MessageSurface({ children }: Readonly<MessageSurfaceProps>) {
  return (
    <div className="rounded-card bg-bg-elevated px-3.5 py-3 inset-ring inset-ring-border">
      {children}
    </div>
  );
}
