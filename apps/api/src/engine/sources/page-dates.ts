import { time } from "@huglead/shared/constants";
import { fetchPublicPage, PAGE_LIMITS } from "../../lib/web/public-fetch.js";
import { publishDateIn } from "../../lib/web/publish-date.js";
import { chunksOf } from "../chunks.js";

const PAGES_AT_ONCE = 5;
const ALL_PAGES_TIMEOUT_MS = 40 * time.ONE_SECOND;

async function readPublishDate(url: string, signal: AbortSignal): Promise<Date | null> {
  const answer = await fetchPublicPage(url, { ...PAGE_LIMITS, signal });
  return answer.ok ? publishDateIn(answer.page.html) : null;
}

export async function readPublishDates(
  urls: readonly string[],
): Promise<ReadonlyMap<string, Date | null>> {
  const signal = AbortSignal.timeout(ALL_PAGES_TIMEOUT_MS);
  const dates = new Map<string, Date | null>();

  for (const chunk of chunksOf([...new Set(urls)], PAGES_AT_ONCE)) {
    if (signal.aborted) {
      break;
    }

    await Promise.all(
      chunk.map(async (url) => {
        dates.set(url, await readPublishDate(url, signal));
      }),
    );
  }

  return dates;
}
