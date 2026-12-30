import type { ContentAccountDto, ContentNetwork, NewsStoryDto } from "@huglead/shared/dtos";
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
