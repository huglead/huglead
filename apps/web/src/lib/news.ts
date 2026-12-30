import { time } from "@huglead/shared/constants";
import type { NewsDto, NewsStoryDto } from "@huglead/shared/dtos";

const POLL_MS = 2 * time.ONE_SECOND;

export interface FrontPage {
  lead: NewsStoryDto;
  others: NewsStoryDto[];
}

export function mayShowPhoto({
  isPhotoPending,
  photoUrl,
}: Pick<NewsStoryDto, "isPhotoPending" | "photoUrl">): boolean {
  return photoUrl !== null || isPhotoPending;
}

export function newsPollMs(news: NewsDto | undefined): number | false {
  const isComplete =
    news === undefined ||
    (news.status !== "searching" && !news.stories.some(({ isPhotoPending }) => isPhotoPending));

  return isComplete ? false : POLL_MS;
}

export function frontPageOf(stories: readonly NewsStoryDto[]): FrontPage | null {
  const lead = stories.find(mayShowPhoto) ?? stories[0];
  return lead === undefined ? null : { lead, others: stories.filter(({ id }) => id !== lead.id) };
}
