import { routes } from "@huglead/shared/constants";
import type { NewsStoryDto } from "@huglead/shared/dtos";
import { Button, Heading } from "@huglead/ui";
import { mayShowPhoto } from "../../lib/news";
import { StoryPhoto } from "./StoryPhoto";

interface StartWithStoryProps {
  isAskedFor: boolean;
  mayGenerate: boolean;
  onGenerate: (story: NewsStoryDto) => void;
  organizationSlug: string;
  story: NewsStoryDto;
}

export function StartWithStory({
  isAskedFor,
  mayGenerate,
  onGenerate,
  organizationSlug,
  story,
}: Readonly<StartWithStoryProps>) {
  return (
    <section className="flex shrink-0 overflow-clip rounded-card bg-bg-control shadow-control max-sm:flex-col">
      {mayShowPhoto(story) ? (
        <StoryPhoto
          className="max-sm:aspect-video sm:w-34 sm:shrink-0"
          loading="eager"
          small
          story={story}
        />
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col items-start justify-between gap-4 p-4">
        <Heading className="text-base/5.5 text-pretty wrap-anywhere" level={5}>
          {story.title}
        </Heading>
        <div className="flex flex-wrap gap-1">
          <Button disabled={!mayGenerate} onClick={() => onGenerate(story)}>
            {isAskedFor ? "Generate post" : "Start with this story"}
          </Button>
          {isAskedFor ? null : (
            <Button
              color="neutral"
              href={routes.organizationNews(organizationSlug)}
              variant="plain"
            >
              See all news
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
