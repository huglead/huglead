import type {
  ContentAccountDto,
  ContentNetwork,
  ContentPostSummaryDto,
  NewsStoryDto,
} from "@huglead/shared/dtos";
import { newsStory } from "./news-fixture";

export const CLINIC_STORY: NewsStoryDto = newsStory("Clinics lose 14 days", {
  id: "5e0f1c1a-3f0e-4b7f-9a55-0a4c5f8d1b01",
  photoUrl: "https://cdn.example/clinic.webp",
  publisher: "Clinic Times",
});

export const DESK_STORY: NewsStoryDto = newsStory("Front desks are hard to fill", {
  id: "5e0f1c1a-3f0e-4b7f-9a55-0a4c5f8d1b02",
});

export function contentAccount(
  network: ContentNetwork,
  changes?: Partial<ContentAccountDto>,
): ContentAccountDto {
  return { id: `id-${network}`, name: `Ada on ${network}`, network, status: "active", ...changes };
}

export function postSummary(
  id: string,
  changes?: Partial<ContentPostSummaryDto>,
): ContentPostSummaryDto {
  const { id: storyId, photoUrl, publisher, title } = CLINIC_STORY;

  return {
    id,
    hasStoryLink: true,
    isMissed: false,
    scheduledAt: "2026-12-30T12:00:00.000Z",
    status: "draft",
    story: { id: storyId, photoUrl, publisher, title },
    versions: [{ network: "linkedin", state: "ready" }],
    words: null,
    ...changes,
  };
}
