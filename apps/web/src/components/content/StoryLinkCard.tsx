import { LinkIcon, XMarkIcon } from "@heroicons/react/24/outline";
import type { ContentPostDto } from "@huglead/shared/dtos";
import { Button, ButtonIcon, Text } from "@huglead/ui";
import { siteOf } from "../../lib/content-posts";
import { mayShowPhoto } from "../../lib/news";
import { StoryPhoto } from "./StoryPhoto";

interface StoryLinkCardProps {
  hasStoryLink: boolean;
  onChange?: (hasStoryLink: boolean) => void;
  story: ContentPostDto["story"];
}

export function StoryLinkCard({ hasStoryLink, onChange, story }: Readonly<StoryLinkCardProps>) {
  if (!hasStoryLink) {
    return onChange === undefined ? null : (
      <Button color="neutral" onClick={() => onChange(true)} size="sm" variant="plain">
        <LinkIcon />
        Add story link
      </Button>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-3 rounded-control-sm bg-bg-elevated p-1.5 pr-2 inset-ring inset-ring-border">
      {mayShowPhoto(story) ? (
        <StoryPhoto
          className="h-12 w-18 shrink-0 rounded-chip"
          loading="eager"
          small
          story={story}
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <Text className="truncate font-medium">{story.title}</Text>
        <Text className="truncate text-dense/4.5 text-fg-muted">{siteOf(story.url)}</Text>
      </div>
      {onChange === undefined ? null : (
        <ButtonIcon aria-label="Remove the story link" onClick={() => onChange(false)}>
          <XMarkIcon className="size-4" />
        </ButtonIcon>
      )}
    </div>
  );
}
