import type { EngineMessageOf } from "../messages.js";
import { fetchNews } from "../news/fetch-news.js";

export async function contentNewsJob({
  organizationId,
  requestedAt,
  userId,
}: EngineMessageOf<"content.news">): Promise<void> {
  await fetchNews({ organizationId, requestedAt: new Date(requestedAt) }, userId);
}
