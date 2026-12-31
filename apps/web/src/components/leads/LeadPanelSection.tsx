import { cn, Heading } from "@huglead/ui";
import type { ReactNode, Ref } from "react";

interface LeadPanelSectionProps {
  children: ReactNode;
  className?: string;
  focusRef?: Ref<HTMLElement>;
  title?: string;
}

export function LeadPanelSection({
  children,
  className,
  focusRef,
  title,
}: Readonly<LeadPanelSectionProps>) {
  return (
    <section
      className={cn(
        "border-t border-border px-4 py-5 outline-none first-of-type:border-t-0 sm:px-5",
        "**:scroll-mt-24 **:scroll-mb-16",
        className,
      )}
      ref={focusRef}
      tabIndex={focusRef === undefined ? undefined : -1}
    >
      {title === undefined ? null : (
        <Heading level={3} className="mb-3 text-sm/5 font-semibold tracking-normal">
          {title}
        </Heading>
      )}
      {children}
    </section>
  );
}
