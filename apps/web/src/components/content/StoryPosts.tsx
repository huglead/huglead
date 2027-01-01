import type { ContentPostSummaryDto, NewsStoryDto } from "@huglead/shared/dtos";
import { Button, cn } from "@huglead/ui";
import { useKeepPlaceFocus } from "../../hooks/useKeepPlaceFocus";
import { useFormatNow } from "../../hooks/useNowTick";
import { dayAndTime } from "../../lib/content-calendar";
import { isBeingWritten, postStart, type StoryProgress } from "../../lib/content-posts";
import { postOutcome } from "../../lib/content-sending";
import { GeneratePostButton } from "./GeneratePostButton";
import { NOT_WRITTEN, POST_OUTCOME_LABELS, WRITING } from "./post-labels.constant";

interface StoryPostsProps {
  mayGenerate: boolean;
  onGenerate: (story: NewsStoryDto) => void;
  onOpen: (postId: string) => void;
  postId: string | null;
  posts: readonly ContentPostSummaryDto[];
  progress: StoryProgress;
  story: NewsStoryDto;
}

function nameOf(post: ContentPostSummaryDto, now: number): string {
  if (post.status !== "draft") {
    return dayAndTime(new Date(post.scheduledAt), new Date(now));
  }

  return postStart(post) ?? (isBeingWritten(post) ? WRITING : NOT_WRITTEN);
}

export function StoryPosts({
  mayGenerate,
  onGenerate,
  onOpen,
  postId,
  posts,
  progress,
  story,
}: Readonly<StoryPostsProps>) {
  const now = useFormatNow();
  const { elementRef, placeRef } = useKeepPlaceFocus<HTMLButtonElement>();
  const isListed = posts.some(({ id }) => id !== postId);

  return (
    <section
      className={cn(
        "p-4 max-lg:order-4 max-lg:grow max-lg:border-t max-lg:border-border max-lg:bg-bg-elevated",
        "lg:px-7 lg:pt-0 lg:pb-7",
      )}
    >
      {isListed ? (
        <ul aria-label="Posts from this story" className="-mx-2.5 mb-3 flex flex-col gap-0.5">
          {posts.map((post) => {
            const isOpen = post.id === postId;

            return (
              <li key={post.id}>
                <Button
                  aria-current={isOpen ? "true" : undefined}
                  className={cn(
                    "h-9 w-full gap-3 px-2.5 text-sm/5 font-normal max-lg:h-11",
                    isOpen ? "bg-bg-chip font-medium" : "",
                  )}
                  color="strong"
                  insetFocus
                  onClick={() => onOpen(post.id)}
                  variant="row"
                >
                  <span className={cn("min-w-0 flex-1 truncate", isOpen ? "" : "text-fg-soft")}>
                    {nameOf(post, now)}
                  </span>
                  <span className="shrink-0 font-normal text-fg-muted">
                    {POST_OUTCOME_LABELS[postOutcome(post)].label}
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="flex h-9 outline-none" ref={placeRef} tabIndex={-1}>
        {progress === "writing" ? null : (
          <GeneratePostButton
            disabled={!mayGenerate}
            onGenerate={onGenerate}
            progress={progress}
            ref={elementRef}
            story={story}
          />
        )}
      </div>
    </section>
  );
}
