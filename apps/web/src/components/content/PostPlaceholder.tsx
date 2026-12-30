import { CloseButton, cn, Text } from "@huglead/ui";
import { isMissing } from "../../lib/api-response";
import { LoadErrorRetry } from "../LoadErrorRetry";
import {
  POST_BAR_CLASS,
  POST_BODY_CLASS,
  POST_SHEET_CLASS,
  POST_SIDE_CLASS,
  POST_STORY_SIDE_CLASS,
} from "./post-layout.constant";

interface PostPlaceholderProps {
  error: Error | null;
  onClose: () => void;
  onRetry: () => void;
  titleId: string;
}

export function PostPlaceholder({
  error,
  onClose,
  onRetry,
  titleId,
}: Readonly<PostPlaceholderProps>) {
  if (error !== null) {
    return (
      <>
        <header className={cn(POST_BAR_CLASS, "justify-end")}>
          <Text className="sr-only" id={titleId}>
            Post
          </Text>
          <CloseButton className="size-10 lg:size-9" onClick={onClose} />
        </header>
        <div className="flex flex-1 flex-col items-center justify-center p-7 pb-22">
          {isMissing(error) ? (
            <Text className="text-fg-soft">This post is no longer here.</Text>
          ) : (
            <LoadErrorRetry message="We couldn't load this post." onRetry={onRetry} />
          )}
        </div>
      </>
    );
  }

  return (
    <div className={POST_SHEET_CLASS}>
      <Text className="sr-only" id={titleId}>
        Post
      </Text>
      <div className={POST_STORY_SIDE_CLASS}>
        <div className="max-lg:order-2 max-lg:border-b max-lg:border-border max-lg:bg-bg-elevated max-lg:p-4">
          <span className="skeleton block max-lg:size-20 max-lg:rounded-control lg:h-44" />
          <div className="mt-3 flex flex-col gap-2 lg:mt-7 lg:px-7">
            <span className="skeleton h-3.5 w-32 rounded-chip" />
            <span className="skeleton h-5 rounded-chip" />
            <span className="skeleton h-5 w-3/5 rounded-chip" />
          </div>
        </div>
      </div>
      <div className={POST_SIDE_CLASS}>
        <header className={cn(POST_BAR_CLASS, "justify-end")}>
          <CloseButton className="size-10 lg:size-9" onClick={onClose} />
        </header>
        <div className={POST_BODY_CLASS}>
          <span className="skeleton min-h-60 flex-1 rounded-control" />
        </div>
      </div>
    </div>
  );
}
