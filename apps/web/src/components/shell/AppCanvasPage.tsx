"use client";

import { cn } from "@huglead/ui";
import type { ReactNode } from "react";
import { OrganizationAccessBanner } from "../organizations/OrganizationAccessBanner";
import { useAppFrame } from "./AppFrameContext";
import { SidebarToggle } from "./SidebarToggle";

interface AppCanvasPageProps {
  children: ReactNode;
  header: ReactNode;
}

export function AppCanvasPage({ children, header }: Readonly<AppCanvasPageProps>) {
  const { collapsed } = useAppFrame();

  return (
    <div
      className={cn(
        "flex h-dvh flex-col px-2 pb-2 sm:px-3.5 sm:pb-3.5 lg:pt-4.5 lg:pr-3.5",
        "lg:transition-[padding] lg:duration-240 lg:ease-travel",
        collapsed ? "lg:pl-3.5" : "lg:pl-5",
      )}
    >
      <header className="-ml-1 flex h-14 shrink-0 items-center gap-1.5 lg:mb-4.5 lg:-ml-2 lg:h-9 lg:gap-2">
        <SidebarToggle />
        {header}
      </header>
      <div className="mb-3.5 shrink-0 empty:hidden">
        <OrganizationAccessBanner />
      </div>
      <div className="relative min-h-0 flex-1 overflow-clip rounded-panel bg-bg shadow-panel">
        {children}
      </div>
    </div>
  );
}
