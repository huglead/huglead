import { cn, Subheading, Text } from "@huglead/ui";
import { useId, type ReactNode, type Ref } from "react";

interface AccountSectionProps {
  children: ReactNode;
  description?: ReactNode;
  ref?: Ref<HTMLElement>;
  status?: ReactNode;
  title: string;
  wide?: boolean;
}

export function AccountSection({
  children,
  description,
  ref,
  status,
  title,
  wide = false,
}: Readonly<AccountSectionProps>) {
  const titleId = useId();
  const focusTarget = ref === undefined ? null : { "aria-labelledby": titleId, ref, tabIndex: -1 };

  return (
    <section
      className={cn(
        "grid gap-x-10 gap-y-3.5 border-t border-border p-4.5 outline-none first:border-t-0",
        "sm:gap-y-4.5 sm:px-7 sm:py-6.5 @min-[54rem]:grid-cols-[18.75rem_minmax(0,1fr)]",
      )}
      {...focusTarget}
    >
      <div className="flex flex-col gap-0.75 sm:gap-1">
        <div className="flex items-center gap-3">
          <Subheading
            className="text-base/5.5 font-semibold sm:text-prose/5.5"
            id={titleId}
            level={5}
          >
            {title}
          </Subheading>
          {status}
        </div>
        {description === undefined ? null : <Text className="text-fg-muted">{description}</Text>}
      </div>

      <div className={cn("flex min-w-0 flex-col gap-4", wide ? "max-w-180" : "max-w-140")}>
        {children}
      </div>
    </section>
  );
}
