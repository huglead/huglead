import { time } from "@huglead/shared/constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerHtml, answerPage, clearPages, linkedData } from "../../../helpers/pinned-pages.js";

vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "93.184.216.34", family: 4 }],
}));

vi.mock("../../../../src/lib/web/pinned-agent.js", async (importActual) => ({
  ...(await importActual<typeof import("../../../../src/lib/web/pinned-agent.js")>()),
  createPinnedAgent: (await import("../../../helpers/pinned-pages.js")).createPageAgent,
}));

const { readPublishDates } = await import("../../../../src/engine/sources/page-dates.js");

const DAY = "2026-12-20";
const FAST = "https://news.example/fast";

function answerNever(url: string): string[] {
  const never = () => new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) });
  return answerPage(url, () => new Response(never(), { headers: { "Content-Type": "text/html" } }));
}

function slowUrls(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `https://slow.example/${String(index)}`);
}

beforeEach(() => {
  clearPages();
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("readPublishDates", () => {
  it("gives up on each slow page after ten seconds and still reads the last of twenty", async () => {
    const slow = slowUrls(19);
    slow.forEach(answerNever);
    const requests = answerHtml(FAST, linkedData("NewsArticle", { datePublished: DAY }));

    const dates = readPublishDates([...slow, FAST, FAST]);
    await vi.advanceTimersByTimeAsync(40 * time.ONE_SECOND);

    await expect(dates).resolves.toEqual(
      new Map<string, Date | null>([
        ...slow.map((url): [string, null] => [url, null]),
        [FAST, new Date(DAY)],
      ]),
    );
    expect(requests).toHaveLength(1);
  });

  it("spends no more than 40 seconds on a run, however many pages are slow", async () => {
    const requests = slowUrls(50).map(answerNever);

    const dates = readPublishDates(slowUrls(50));
    await vi.advanceTimersByTimeAsync(40 * time.ONE_SECOND);

    await expect(dates).resolves.toBeInstanceOf(Map);
    expect(requests.flat()).toHaveLength(20);
  });
});
