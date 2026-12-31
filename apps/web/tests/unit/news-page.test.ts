// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import type { ContentDto, NewsDto } from "@huglead/shared/dtos";
import { act, Component, createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreeContentPage } from "../../src/components/content/FreeContentPage";
import { NewsPage } from "../../src/components/content/NewsPage";
import { CONTENT_ORGANIZATION, mountContentPage } from "../support/content-page";
import { buttonNamed, unmountAll } from "../support/dom";
import { newsStory } from "../support/news-fixture";
import { refusal } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

vi.mock("next/navigation", async () => (await import("../support/navigation")).navigation);

const ON: ContentDto = {
  status: "on",
  isOn: true,
  connecting: "unavailable",
  accounts: [],
  draftCount: 0,
};
const SEARCHING = "Looking for news about your market";
const FAILED = "We couldn't load the news.";

class Caught extends Component<{ children: ReactNode }, { message: string | null }> {
  public override state = { message: null };

  public static getDerivedStateFromError({ message }: Error) {
    return { message };
  }

  public override render(): ReactNode {
    return this.state.message ?? this.props.children;
  }
}

interface AskedNews {
  answers: (NewsDto | Response)[];
  waiting: (string | null)[];
}

function renderPage(
  page: typeof FreeContentPage | typeof NewsPage,
  content: ContentDto,
  ...answers: AskedNews["answers"]
): AskedNews {
  const news: AskedNews = { answers, waiting: [] };
  mountContentPage(() => createElement(Caught, null, createElement(page)), {
    "GET content": async () => content,
    "GET news": async (_body, search) => {
      news.waiting.push(search.get("waiting"));
      return news.answers.length > 1 ? news.answers.shift() : news.answers[0];
    },
    "GET posts": async () => [],
  });

  return news;
}

async function pass(ms: number): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

function shown(): string {
  return document.body.textContent;
}

function titles(): string[] {
  return [...document.querySelectorAll("article :is(h2, h3)")].map(
    ({ textContent }) => textContent,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime("2026-12-30T09:00:00.000Z");
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("the News page", () => {
  it("waits for the first search and shows its stories without a reload", async () => {
    const pending = newsStory("a", { isPhotoPending: true });
    const news = renderPage(
      NewsPage,
      ON,
      { status: "searching", stories: [] },
      { status: "searching", stories: [] },
      { status: "ready", stories: [pending, newsStory("b")] },
      { status: "ready", stories: [newsStory("a"), newsStory("b")] },
    );

    await pass(time.ONE_SECOND);
    expect(shown()).toContain(SEARCHING);
    await pass(2 * time.ONE_SECOND);
    expect(titles()).toEqual([]);
    await pass(2 * time.ONE_SECOND);
    expect(shown()).not.toContain(SEARCHING);
    expect(titles()).toEqual(["a", "b"]);
    await pass(time.ONE_MINUTE);
    expect(news.waiting).toEqual([null, "true", "true", null]);
  });

  it("keeps the old stories without a word while new ones are searched", async () => {
    renderPage(
      NewsPage,
      ON,
      { status: "searching", stories: [newsStory("old")] },
      { status: "ready", stories: [newsStory("new")] },
    );

    await pass(time.ONE_SECOND);
    expect(titles()).toEqual(["old"]);
    expect(shown()).not.toContain(SEARCHING);
    expect(shown()).not.toContain("More top stories");
    await pass(2 * time.ONE_SECOND);
    expect(titles()).toEqual(["new"]);
  });

  it("starts a new search only when somebody tries a failed one again", async () => {
    const news = renderPage(
      NewsPage,
      ON,
      { status: "searching", stories: [] },
      { status: "failed", stories: [] },
      { status: "searching", stories: [] },
    );

    await pass(3 * time.ONE_SECOND);
    expect(shown()).toContain(FAILED);
    await pass(time.ONE_MINUTE);
    act(() => buttonNamed("Try again").click());
    await pass(time.ONE_SECOND);
    expect(shown()).toContain(SEARCHING);
    expect(news.waiting.slice(0, 3)).toEqual([null, "true", null]);
  });

  it("can be tried again when nothing answers", async () => {
    const news = renderPage(NewsPage, ON, refusal("Down", 500));

    await pass(time.ONE_MINUTE);
    expect(shown()).toContain(FAILED);
    news.answers = [{ status: "ready", stories: [newsStory("a")] }];
    act(() => buttonNamed("Try again").click());
    await pass(time.ONE_SECOND);
    expect(titles()).toEqual(["a"]);
  });

  it("asks no more when the answers stop during a search, and starts a new one on a try", async () => {
    const news = renderPage(
      NewsPage,
      ON,
      { status: "searching", stories: [] },
      refusal("Down", 500),
    );

    await pass(time.ONE_MINUTE);
    expect(shown()).toContain(FAILED);
    const asked = news.waiting.length;
    expect(new Set(news.waiting.slice(1))).toEqual(new Set(["true"]));
    await pass(time.ONE_HOUR);
    expect(news.waiting).toHaveLength(asked);

    news.answers = [{ status: "ready", stories: [newsStory("a")] }];
    act(() => buttonNamed("Try again").click());
    await pass(time.ONE_SECOND);
    expect(news.waiting.slice(asked)).toEqual([null]);
    expect(titles()).toEqual(["a"]);
  });

  it.each<[NewsDto["status"], string, string | null]>([
    ["ready", "No news yet", null],
    ["unknown_market", "Huglead doesn't know your market yet", "/acme/settings/profile"],
  ])("without stories says what %s means", async (status, title, href) => {
    renderPage(NewsPage, ON, { status, stories: [] });

    await pass(time.ONE_SECOND);
    expect(shown()).toContain(title);
    expect(document.querySelector("main a, a")?.getAttribute("href") ?? null).toBe(href);
  });

  it("says why there is no news without a key, and offers nothing to press", async () => {
    renderPage(NewsPage, ON, { status: "unavailable", stories: [] });

    await pass(time.ONE_SECOND);
    expect(shown()).toContain("News isn't available yet");
    expect(shown()).toContain("Huglead's context.dev key is missing.");
    expect(
      [...document.querySelectorAll("a, button")].map((one) => one.getAttribute("aria-label")),
    ).toEqual(["Toggle sidebar"]);
  });

  it("keeps the stories it has without a key", async () => {
    renderPage(NewsPage, ON, { status: "unavailable", stories: [newsStory("old")] });

    await pass(time.ONE_SECOND);
    expect(titles()).toEqual(["old"]);
    expect(shown()).not.toContain("News isn't available yet");
  });

  it("promises no news while Social posts are off", async () => {
    renderPage(NewsPage, { ...ON, isOn: false }, { status: "ready", stories: [] });

    await pass(time.ONE_SECOND);
    expect(shown()).toContain("Social posts are off. No news comes in, and scheduled posts wait.");
    expect(shown()).toContain("Turn on Social posts, and news about your market shows up here.");
  });

  it("shows what strangers wrote as plain text, and the publisher in place of a missing photo", async () => {
    const markup = '<img src=x onerror="alert(1)"> [link](https://evil.example)';
    const photoUrl = "https://cdn.example/content/a.webp";
    renderPage(NewsPage, ON, {
      status: "ready",
      stories: [
        newsStory(markup, { publisher: "Studio Post", summary: markup }),
        newsStory("b", { photoUrl }),
      ],
    });

    await pass(time.ONE_SECOND);
    expect(titles()).toEqual(["b", markup]);
    expect([...document.querySelectorAll("img")].map(({ src }) => src)).toEqual([photoUrl]);
    expect(document.querySelectorAll("article a")).toHaveLength(0);
    const tiles = () =>
      [...document.querySelectorAll("article > [aria-hidden]")].map(
        ({ textContent }) => textContent,
      );
    expect(tiles()).toEqual(["Studio Post"]);

    act(() => {
      document.querySelector("img")?.dispatchEvent(new Event("error"));
    });
    expect(tiles()).toEqual(["The Ledger", "Studio Post"]);
  });
});

describe("both pages", () => {
  it.each([
    ["News", NewsPage],
    ["Social posts", FreeContentPage],
  ])("%s isn't there once the api says it is off, and asks for no news", async (_name, page) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const news = renderPage(page, { status: "off" }, { status: "ready", stories: [] });

    await pass(time.ONE_SECOND);
    expect(shown()).toBe("NOT_FOUND");
    expect(news.waiting).toEqual([]);
    vi.mocked(console.error).mockRestore();
  });

  it.each([
    ["News", NewsPage],
    ["Social posts", FreeContentPage],
  ])("%s isn't there after the plan ended, and asks for nothing", async (_name, page) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { calls } = mountContentPage(
      () => createElement(Caught, null, createElement(page)),
      {},
      { ...CONTENT_ORGANIZATION, accessState: "restricted", viewerRole: "owner" },
    );

    expect(shown()).toBe("NOT_FOUND");
    await pass(time.ONE_SECOND);
    expect(calls).toEqual([]);
    vi.mocked(console.error).mockRestore();
  });

  it("say why nothing can be connected yet, without a button for it", async () => {
    renderPage(FreeContentPage, ON);

    await pass(time.ONE_SECOND);
    expect([...document.querySelectorAll("li")].map(({ textContent }) => textContent)).toEqual([
      "LinkedIn",
      "X",
    ]);
    expect(shown()).toContain(
      "Connecting isn't available yet. Huglead's AdaptlyPost key is missing.",
    );
    expect(document.querySelectorAll("section button")).toHaveLength(0);
  });
});
