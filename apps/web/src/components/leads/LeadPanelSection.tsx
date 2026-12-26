import { Heading } from "@huglead/ui";
import type { ReactNode, Ref } from "react";

interface LeadPanelSectionProps {
  children: ReactNode;
  focusRef?: Ref<HTMLElement>;
  title?: string;
}

export function LeadPanelSection({ children, focusRef, title }: Readonly<LeadPanelSectionProps>) {
  return (
    <section
      className="border-t border-border px-4 py-5 outline-none sm:px-5"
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
