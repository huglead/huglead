import { ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";
import type { LeadSignalDto } from "@huglead/shared/dtos";
import { cn, Link } from "@huglead/ui";
import { sourceLinkLabel } from "../../lib/lead-labels";
import type { SignalBody } from "../../lib/signal-body";
import { ExpandableText } from "./ExpandableText";
import { SourceLogo } from "./SourceLogo";

interface SignalCardProps {
  body: SignalBody | null;
  signal: Pick<LeadSignalDto, "source" | "url">;
}

const LINES = 4;

export function SignalCard({ body, signal: { source, url } }: Readonly<SignalCardProps>) {
  return (
    <div className="overflow-clip rounded-card bg-bg-elevated inset-ring inset-ring-border">
      {body === null ? null : (
        <div className="px-3.5 pt-3 pb-2.5">
          <ExpandableText className="text-sm/5.5" lines={LINES} name={body.name} text={body.text} />
        </div>
      )}
      {url === null ? null : (
        <Link
          className={cn(
            "flex items-center gap-2 px-3.5 py-2.5 text-label/5 font-medium hover:bg-bg-hover",
            "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
            body === null
              ? "focus-visible:rounded-card"
              : "border-t border-border focus-visible:rounded-b-card",
          )}
          href={url}
          rel="noopener noreferrer"
          target="_blank"
        >
          <SourceLogo size="sm" source={source} />
          {sourceLinkLabel(source)}
          <ArrowTopRightOnSquareIcon aria-hidden="true" className="ml-auto size-3.5 shrink-0" />
        </Link>
      )}
    </div>
  );
}
