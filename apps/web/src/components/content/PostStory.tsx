import { ArrowUpRightIcon } from "@heroicons/react/24/outline";
import type { NewsStoryDto } from "@huglead/shared/dtos";
import { Heading, Link, Text } from "@huglead/ui";
import { mayShowPhoto } from "../../lib/news";
import { StoryByline } from "./StoryByline";
import { StoryPhoto } from "./StoryPhoto";

interface PostStoryProps {
  story: NewsStoryDto;
  titleId: string;
  url: string | null;
}

export function PostStory({ story, titleId, url }: Readonly<PostStoryProps>) {
  const { summary, title } = story;

  return (
    <section className="max-lg:order-2 max-lg:border-b max-lg:border-border max-lg:bg-bg-elevated max-lg:p-4">
      <div className="max-lg:flex max-lg:gap-3.5">
        {mayShowPhoto(story) ? (
          <StoryPhoto
            className="max-lg:size-20 max-lg:shrink-0 max-lg:rounded-control lg:h-44"
            loading="eager"
            small
            story={story}
          />
        ) : null}
        <div className="min-w-0 lg:px-7 lg:pt-6">
          <StoryByline className="text-dense/5 text-fg-muted" story={story} />
          <Heading
            className="mt-0.5 text-base/5.5 text-pretty wrap-anywhere lg:mt-1.5 lg:text-title"
            id={titleId}
            level={2}
          >
            {title}
          </Heading>
        </div>
      </div>
      <div className="flex flex-col items-start lg:px-7 lg:pb-6">
        {summary === "" ? null : (
          <Text className="mt-3 text-sm/5.5 text-pretty wrap-anywhere text-fg-soft lg:text-card/6">
            {summary}
          </Text>
        )}
        {url === null ? (
          <span aria-hidden="true" className="skeleton mt-2 h-5 w-28 rounded-chip lg:mt-3" />
        ) : (
          <Link
            className="mt-2 inline-flex items-center gap-1 text-sm/5 font-medium lg:mt-3"
            href={url}
            rel="noopener noreferrer"
            target="_blank"
          >
            Read the story
            <ArrowUpRightIcon aria-hidden="true" className="size-4 shrink-0" />
          </Link>
        )}
      </div>
    </section>
  );
}
