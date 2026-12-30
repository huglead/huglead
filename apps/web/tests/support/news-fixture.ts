import type { NewsStoryDto } from "@huglead/shared/dtos";

export function newsStory(title: string, changes: Partial<NewsStoryDto> = {}): NewsStoryDto {
  return {
    id: `story-${title}`,
    isPhotoPending: false,
    photoUrl: null,
    publishedAt: "2026-12-28T09:00:00.000Z",
    publisher: "The Ledger",
    summary: `What ${title} means`,
    title,
    ...changes,
  };
}
