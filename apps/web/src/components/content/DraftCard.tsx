import type { ContentPostSummaryDto } from "@huglead/shared/dtos";
import { cn, Link } from "@huglead/ui";
import { usePathname } from "next/navigation";
import { CONTENT_NETWORK_NAMES } from "../../lib/content-accounts";
import { isBeingWritten, showsPhoto } from "../../lib/content-posts";
import { postHref } from "../../lib/post-address";
import { LoadingRing } from "../LoadingRing";
import { ContentNetworkLogo } from "./ContentNetworkLogo";
import { NOT_WRITTEN, WRITING } from "./post-labels.constant";
import { StoryPhoto } from "./StoryPhoto";

interface DraftCardProps {
  onOpen: (postId: string) => void;
  post: ContentPostSummaryDto;
}

function DraftFoot({ post }: Readonly<Pick<DraftCardProps, "post">>) {
  const { isMissed, story, versions, words } = post;

  if (words === null) {
    return isBeingWritten(post) ? (
      <>
        <LoadingRing size="xs" />
        {WRITING}
      </>
    ) : (
      NOT_WRITTEN
    );
  }

  return (
    <>
      <span className="flex shrink-0 gap-1.25 text-logo-mono">
        {versions
          .filter(({ state }) => state === "ready")
          .map(({ network }) => (
            <span key={network}>
              <ContentNetworkLogo className="size-3.5" network={network} />
              <span className="sr-only">{CONTENT_NETWORK_NAMES[network]}</span>
            </span>
          ))}
      </span>
      {isMissed ? (
        <span className="text-warning-ink">Missed its time</span>
      ) : (
        <span className="truncate">{story.publisher}</span>
      )}
    </>
  );
}

export function DraftCard({ onOpen, post }: Readonly<DraftCardProps>) {
  const pathname = usePathname();
  const { id, story, words } = post;
  const isWriting = words === null && isBeingWritten(post);
  const hasPhoto = showsPhoto(post);

  return (
    <li
      className={cn(
        "relative flex min-w-0 items-stretch gap-3.5 rounded-panel bg-bg p-2.5 pr-4 shadow-panel",
        "transition-colors duration-150 ease-quick hover:bg-bg-control-hover",
        hasPhoto ? "" : "pl-4",
      )}
    >
      {hasPhoto ? (
        <StoryPhoto
          className={cn("h-19 w-21 shrink-0 rounded-control-sm", isWriting ? "opacity-60" : "")}
          loading="lazy"
          small
          story={{ ...story, isPhotoPending: false }}
        />
      ) : null}
      <div className="flex min-h-19 min-w-0 flex-1 flex-col justify-between gap-2 py-0.5">
        <Link
          className={cn(
            "line-clamp-2 text-row/5 font-medium wrap-anywhere text-fg outline-none",
            "after:absolute after:inset-0 after:rounded-panel hover:no-underline",
            "focus-visible:after:outline-2 focus-visible:after:outline-offset-2",
            "focus-visible:after:outline-accent",
          )}
          href={postHref(pathname, id)}
          onNavigate={(event) => {
            event.preventDefault();
            onOpen(id);
          }}
          prefetch={false}
          scroll={false}
        >
          {words ?? story.title}
        </Link>
        <div className="flex items-center gap-2 text-dense/4.5 text-fg-muted">
          <DraftFoot post={post} />
        </div>
      </div>
    </li>
  );
}
