import type { NewsStoryDto } from "@huglead/shared/dtos";
import { Heading } from "@huglead/ui";
import { STORY_PHOTO_CLASS } from "./news-layout.constant";
import { StoryByline } from "./StoryByline";
import { StoryPhoto } from "./StoryPhoto";

interface StoryCardProps {
  story: NewsStoryDto;
}

export function StoryCard({ story }: Readonly<StoryCardProps>) {
  return (
    <article className="flex flex-col">
      <StoryPhoto className={STORY_PHOTO_CLASS} loading="lazy" story={story} />
      <Heading className="mt-3.5 mb-4 font-medium text-pretty wrap-anywhere" level={3}>
        {story.title}
      </Heading>
      <StoryByline className="mt-auto text-fg-soft" story={story} />
    </article>
  );
}
