import type { ReactNode, Ref } from "react";
import { AccountSection } from "../../account/AccountSection";

interface SingleFieldSectionProps {
  children: ReactNode;
  description: string;
  ref?: Ref<HTMLDivElement>;
  // How the field saves: its own label, where that would stand, is hidden.
  status?: ReactNode;
  title: string;
}

export function SingleFieldSection({
  children,
  description,
  ref,
  status,
  title,
}: Readonly<SingleFieldSectionProps>) {
  return (
    <AccountSection description={description} status={status} title={title}>
      <div className="flex flex-col gap-5 [&>:first-child>[data-group-label]]:sr-only" ref={ref}>
        {children}
      </div>
    </AccountSection>
  );
}
