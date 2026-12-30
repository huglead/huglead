"use client";

import type { NewsStoryDto } from "@huglead/shared/dtos";
import { Heading, Presence } from "@huglead/ui";
import { useRef } from "react";
import { useNews } from "../../hooks/useNews";
import { type PostDesk, usePostDesk } from "../../hooks/usePostDesk";
import { useReturnFocus } from "../../hooks/useReturnFocus";
import type { ActiveContent } from "../../lib/content-accounts";
import { frontPageOf } from "../../lib/news";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { LoadErrorRetry } from "../LoadErrorRetry";
import { AppPage } from "../shell/AppPage";
import { ContentAccountsDialog } from "./ContentAccountsDialog";
import { ContentGate } from "./ContentGate";
import { OffNote } from "./ContentNote";
import { GeneratePostButton } from "./GeneratePostButton";
import { LeadStory } from "./LeadStory";
import { MORE_STORIES_CLASS, STORY_GRID_CLASS } from "./news-layout.constant";
import { NewsEmptyState } from "./NewsEmptyState";
import { NewsSkeleton } from "./NewsSkeleton";
import { PostDialog } from "./PostDialog";
import { StoryCard } from "./StoryCard";

interface NewsProps {
  content: ActiveContent;
}

interface StoriesProps extends NewsProps {
  desk: PostDesk;
}

function Stories({ content, desk }: Readonly<StoriesProps>) {
  const { id: organizationId, slug } = useActiveOrganization();
  const { data: news, isError, refetch } = useNews(organizationId, { enabled: true });
  const frontPage = frontPageOf(news?.stories ?? []);
  const buttonFor = (story: NewsStoryDto) => ({
    disabled: !content.isOn,
    onGenerate: desk.generate,
    progress: desk.progressOf(story.id),
    story,
  });

  if (frontPage !== null) {
    const { lead, others } = frontPage;

    return (
      <div className="group/stories max-w-400" data-off={content.isOn ? undefined : ""}>
        <LeadStory
          action={<GeneratePostButton {...buttonFor(lead)} variant="solid" />}
          key={lead.id}
          story={lead}
        />
        {others.length === 0 ? null : (
          <section className={MORE_STORIES_CLASS}>
            <Heading className="text-heading-20 tracking-normal" level={2}>
              More top stories
            </Heading>
            <div className={STORY_GRID_CLASS}>
              {others.map((story) => (
                <StoryCard
                  action={<GeneratePostButton {...buttonFor(story)} size="sm" />}
                  key={story.id}
                  story={story}
                />
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  if (isError || news?.status === "failed") {
    return <LoadErrorRetry message="We couldn't load the news." onRetry={() => void refetch()} />;
  }

  if (news === undefined || news.status === "searching") {
    return (
      <div className="max-w-400">
        <NewsSkeleton
          line={news === undefined ? undefined : "Looking for news about your market"}
        />
      </div>
    );
  }

  return (
    <NewsEmptyState
      isMarketUnknown={news.status === "unknown_market"}
      isOn={content.isOn}
      organizationSlug={slug}
    />
  );
}

function News({ content }: Readonly<NewsProps>) {
  const desk = usePostDesk(content, "news");
  const { opened, waitingStory } = desk;
  const storiesRef = useRef<HTMLDivElement>(null);

  useReturnFocus(storiesRef, opened !== null || waitingStory !== null);

  return (
    <AppPage title="News">
      <div className="outline-none" ref={storiesRef} tabIndex={-1}>
        {content.isOn ? null : <OffNote hasTurnOn />}
        <Stories content={content} desk={desk} />
      </div>

      <Presence>
        {opened === null ? null : <PostDialog content={content} desk={desk} opened={opened} />}
      </Presence>
      <Presence>
        {waitingStory === null ? null : (
          <ContentAccountsDialog
            content={content}
            firstStory={null}
            onClose={desk.stopWaiting}
            onGenerate={desk.generate}
            problem={null}
            waitingStory={waitingStory}
          />
        )}
      </Presence>
    </AppPage>
  );
}

export function NewsPage() {
  return (
    <ContentGate skeleton={<NewsSkeleton />}>{(content) => <News content={content} />}</ContentGate>
  );
}
