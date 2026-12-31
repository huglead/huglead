import { EnvelopeIcon } from "@heroicons/react/24/outline";
import type { LeadMessageDto } from "@huglead/shared/dtos";
import { cn, Text } from "@huglead/ui";
import type { ReactNode, Ref } from "react";

interface EmailRecipient {
  address: string;
  name: string;
}

interface EmailCardProps {
  from?: string | null;
  isSent?: boolean;
  message: Pick<LeadMessageDto, "subject" | "text">;
  textRef?: Ref<HTMLDivElement>;
  to?: EmailRecipient | null;
}

interface EmailRowProps {
  children: ReactNode;
  label: string;
}

function EmailRow({ children, label }: Readonly<EmailRowProps>) {
  return (
    <div className="flex gap-3 border-b border-border px-3.5 py-2.5">
      <dt className="w-13 shrink-0 text-fg-muted">{label}</dt>
      <dd className="min-w-0 flex-1 wrap-anywhere">{children}</dd>
    </div>
  );
}

export function EmailCard({
  from = null,
  isSent = false,
  message: { subject, text },
  textRef,
  to = null,
}: Readonly<EmailCardProps>) {
  const hasRows = from !== null || to !== null || subject !== null;

  return (
    <div className="overflow-clip rounded-card bg-bg-elevated text-sm/5 inset-ring inset-ring-border">
      <Text
        className={cn(
          "flex items-center gap-2 border-b border-border bg-bg-chip px-3.5 py-2",
          "text-dense/4.75 font-medium text-fg-soft",
        )}
      >
        <EnvelopeIcon aria-hidden="true" className="size-4 shrink-0 text-fg-muted" />
        {isSent ? "Sent email" : "New email"}
      </Text>
      {hasRows ? (
        <dl>
          {from === null ? null : (
            <EmailRow label="From">
              <span className="text-fg-soft">{from}</span>
            </EmailRow>
          )}
          {to === null ? null : (
            <EmailRow label="To">
              <span className="font-medium">{to.name}</span>{" "}
              <span className="inline-block text-fg-muted">{to.address}</span>
            </EmailRow>
          )}
          {subject === null ? null : (
            <EmailRow label="Subject">
              <span className="font-semibold">{subject}</span>
            </EmailRow>
          )}
        </dl>
      ) : null}
      <div
        className="px-3.5 pt-3.5 pb-4 text-sm/5.5 wrap-anywhere whitespace-pre-line text-fg"
        ref={textRef}
      >
        {text}
      </div>
    </div>
  );
}
