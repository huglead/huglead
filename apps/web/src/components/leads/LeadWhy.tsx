import { SparklesIcon } from "@heroicons/react/24/outline";
import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { Heading, Text } from "@huglead/ui";
import { signalLabel } from "../../lib/lead-labels";

interface LeadWhyProps {
  lead: Pick<LeadDetailsDto, "signals" | "whyNow">;
}

export function LeadWhy({ lead: { signals, whyNow } }: Readonly<LeadWhyProps>) {
  const [newest] = signals;
  const reason = whyNow ?? (newest === undefined ? null : signalLabel(newest));

  if (reason === null) {
    return null;
  }

  return (
    <div className="mx-4 rounded-card bg-accent-wash px-4 py-3.5 sm:mx-5">
      <Heading
        className="flex items-center gap-1.5 text-sm/5 font-semibold tracking-normal text-accent-ink"
        level={3}
      >
        <SparklesIcon className="size-4 shrink-0" />
        <span>
          Why this lead
          {whyNow === null ? null : <span className="sr-only">, written by AI</span>}
        </span>
      </Heading>
      <Text className="mt-1 text-card/5.5 wrap-anywhere">{reason}</Text>
    </div>
  );
}
