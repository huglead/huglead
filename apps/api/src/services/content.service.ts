import { type ContentAccount, type NewsStory, repositories } from "@huglead/db";
import type { ContentAccountDto, ContentDto, NewsDto, NewsStoryDto } from "@huglead/shared/dtos";
import { enqueue } from "../engine/enqueue.js";
import { hasUsableKey, reportMissingKey } from "../engine/missing-key.js";
import { isNewsDue, type NewsSettings, newsStatusOf } from "../engine/news/news-request.js";
import { readNewsSearch } from "../engine/news/questions.js";
import { isAdaptlyPostSetUp } from "../engine/vendors/adaptlypost.js";
import { runInBackground } from "../lib/background.js";
import { publicImageUrl } from "../lib/web/public-image-url.js";

interface ReadNewsInput {
  isWaiting: boolean;
  organizationId: string;
}

const NEW_SETTINGS: NewsSettings = {
  isOn: true,
  newsFailedAt: null,
  newsFetchedAt: null,
  newsRequestedAt: null,
};

function toContentAccountDto({ id, name, network, status }: ContentAccount): ContentAccountDto {
  return { id, name, network, status };
}

export function toNewsStoryDto(
  { id, photoKey, photoPendingUntil, publishedAt, publisher, summary, title }: NewsStory,
  now: Date,
): NewsStoryDto {
  return {
    id,
    isPhotoPending: photoPendingUntil !== null && photoPendingUntil > now,
    photoUrl: photoKey === null ? null : publicImageUrl(photoKey),
    publishedAt: publishedAt.toISOString(),
    publisher,
    summary,
    title,
  };
}

export class ContentService {
  public async readContent(organizationId: string): Promise<ContentDto> {
    const [{ isOn }, accounts, draftCount] = await Promise.all([
      this.readSettings(organizationId),
      repositories.contentAccount.listConnected(organizationId),
      repositories.contentPost.countDrafts(organizationId),
    ]);

    return {
      status: "on",
      isOn,
      connecting: isAdaptlyPostSetUp() ? "available" : "unavailable",
      accounts: accounts.map(toContentAccountDto),
      draftCount,
    };
  }

  public async setOn(organizationId: string, isOn: boolean): Promise<void> {
    await repositories.contentSettings.setOn({ isOn, organizationId });
  }

  public async readNews({ isWaiting, organizationId }: ReadNewsInput): Promise<NewsDto> {
    const now = new Date();
    const settings = await this.readSettings(organizationId);
    const stored = await this.readStories(organizationId, settings.newsFetchedAt);
    const stories = stored.map((story) => toNewsStoryDto(story, now));

    if (!hasUsableKey("CONTEXT_DEV_API_KEY")) {
      runInBackground(reportMissingKey("CONTEXT_DEV_API_KEY"), {
        phase: "content_news_missing_key",
      });
      return { status: "unavailable", stories };
    }

    let status = newsStatusOf(settings, now);

    if (status !== "searching" && !isWaiting && isNewsDue(settings, now)) {
      status = await this.requestNews(organizationId, settings, now);
    }

    return {
      status: status === "searching" || stories.length === 0 ? status : "ready",
      stories,
    };
  }

  private async readSettings(organizationId: string): Promise<NewsSettings> {
    return (
      (await repositories.contentSettings.findByOrganizationId(organizationId)) ?? NEW_SETTINGS
    );
  }

  private async readStories(organizationId: string, fetchedAt: Date | null): Promise<NewsStory[]> {
    if (fetchedAt === null) {
      return [];
    }

    return repositories.newsStory.listFetched({ fetchedAt, organizationId });
  }

  private async requestNews(
    organizationId: string,
    settings: NewsSettings,
    requestedAt: Date,
  ): Promise<"searching" | "unknown_market"> {
    if ((await readNewsSearch(organizationId)) === null) {
      return "unknown_market";
    }

    const request = { organizationId, requestedAt };

    if (await repositories.contentSettings.requestNews(request, settings)) {
      try {
        await enqueue({
          type: "content.news",
          organizationId,
          requestedAt: requestedAt.toISOString(),
        });
      } catch (err) {
        await repositories.contentSettings.failNews(request, new Date());
        throw err;
      }
    }

    return "searching";
  }
}
