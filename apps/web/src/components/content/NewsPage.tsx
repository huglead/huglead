"use client";

import { Heading } from "@huglead/ui";
import { useNews } from "../../hooks/useNews";
import { frontPageOf } from "../../lib/news";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { LoadErrorRetry } from "../LoadErrorRetry";
import { AppPage } from "../shell/AppPage";
import { ContentGate } from "./ContentGate";
import { LeadStory } from "./LeadStory";
import { MORE_STORIES_CLASS, STORY_GRID_CLASS } from "./news-layout.constant";
import { NewsEmptyState } from "./NewsEmptyState";
import { NewsSkeleton } from "./NewsSkeleton";
import { StoryCard } from "./StoryCard";

function News() {
  const { id: organizationId, slug } = useActiveOrganization();
  const { data: news, isError, refetch } = useNews(organizationId);
  const frontPage = frontPageOf(news?.stories ?? []);

  if (frontPage !== null) {
    const { lead, others } = frontPage;

    return (
      <div className="max-w-400">
        <LeadStory key={lead.id} story={lead} />
        {others.length === 0 ? null : (
          <section className={MORE_STORIES_CLASS}>
            <Heading className="text-heading-20 tracking-normal" level={2}>
              More top stories
            </Heading>
            <div className={STORY_GRID_CLASS}>
              {others.map((story) => (
                <StoryCard key={story.id} story={story} />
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
    <NewsEmptyState isMarketUnknown={news.status === "unknown_market"} organizationSlug={slug} />
  );
}

export function NewsPage() {
  return (
    <ContentGate skeleton={<NewsSkeleton />}>
      {() => (
        <AppPage title="News">
          <News />
        </AppPage>
      )}
    </ContentGate>
  );
}
