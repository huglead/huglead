import type { NewsStoryDto } from "@huglead/shared/dtos";
import { cn, Heading, Text } from "@huglead/ui";
import { mayShowPhoto } from "../../lib/news";
import { LEAD_CLASS, LEAD_PHOTO_CLASS } from "./news-layout.constant";
import { StoryByline } from "./StoryByline";
import { StoryPhoto } from "./StoryPhoto";

interface LeadStoryProps {
  story: NewsStoryDto;
}

export function LeadStory({ story }: Readonly<LeadStoryProps>) {
  const { summary, title } = story;
  const hasPhoto = mayShowPhoto(story);

  return (
    <article className={cn(hasPhoto ? LEAD_CLASS : null)}>
      <div>
        <StoryByline className="text-fg-soft" story={story} />
        <Heading
          className={cn(
            "mt-2 text-heading-28 text-balance wrap-anywhere",
            "lg:text-heading-36 min-[88rem]:text-heading-42",
          )}
          level={2}
        >
          {title}
        </Heading>
        {summary === "" ? null : (
          <Text className="mt-3 text-base/6 wrap-anywhere text-fg-soft lg:mt-4 lg:text-lg/7">
            {summary}
          </Text>
        )}
      </div>
      {hasPhoto ? <StoryPhoto className={LEAD_PHOTO_CLASS} loading="eager" story={story} /> : null}
    </article>
  );
}
