import type { NewsStoryDto } from "@huglead/shared/dtos";
import { Heading } from "@huglead/ui";
import type { ReactNode } from "react";
import { STORY_PHOTO_CLASS } from "./news-layout.constant";
import { StoryByline } from "./StoryByline";
import { StoryPhoto } from "./StoryPhoto";

interface StoryCardProps {
  action: ReactNode;
  story: NewsStoryDto;
}

export function StoryCard({ action, story }: Readonly<StoryCardProps>) {
  return (
    <article className="flex flex-col">
      <StoryPhoto className={STORY_PHOTO_CLASS} loading="lazy" story={story} />
      <Heading className="mt-3.5 mb-4 font-medium text-pretty wrap-anywhere" level={3}>
        {story.title}
      </Heading>
      <div className="mt-auto flex items-end justify-between gap-3">
        <StoryByline className="my-1.5 min-w-0 wrap-anywhere text-fg-soft" story={story} />
        {action}
      </div>
    </article>
  );
}
