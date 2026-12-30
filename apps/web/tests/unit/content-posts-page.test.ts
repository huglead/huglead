// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type { ContentNetwork } from "@huglead/shared/dtos";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { act, createElement, Fragment, type ComponentType } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreeContentPage } from "../../src/components/content/FreeContentPage";
import { NewsPage } from "../../src/components/content/NewsPage";
import { AppSidebar } from "../../src/components/shell/AppSidebar";
import { FakeContent } from "../support/content-api";
import { CLINIC_STORY, DESK_STORY } from "../support/content-fixture";
import {
  CONTENT_ORGANIZATION,
  mountContentPage,
  openDialog,
  shownToasts,
} from "../support/content-page";
import { buttonNamed, click, press, typeInto, unmountAll, wait } from "../support/dom";
import { followHistory, navigation } from "../support/navigation";
import { refusal } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

vi.mock("next/navigation", async () => (await import("../support/navigation")).navigation);

const WRITING = "Writing your post";
const LINKEDIN_POST = "Fourteen days is a lot of empty chairs.";
const X_POST = "Fourteen empty days. Remind them twice.";
const NEXT_POLL_MS = 3 * time.ONE_SECOND;
const AUTOSAVE_MS = 5 * time.ONE_SECOND;

type Api = ReturnType<typeof mountContentPage>;

async function open(page: ComponentType, content: FakeContent, address: string): Promise<Api> {
  window.history.replaceState(null, "", address);
  const api = mountContentPage(page, content.answers);
  await wait(time.ONE_SECOND);

  return api;
}

const openNews = (content: FakeContent, query = "") =>
  open(NewsPage, content, `/acme/news${query}`);

const openContent = (content: FakeContent, query = "") =>
  open(FreeContentPage, content, `/acme/free-content${query}`);

function dialogText(): string {
  return openDialog()?.textContent ?? "";
}

function postText(): string | undefined {
  return postBox()?.value;
}

function postBox(): HTMLTextAreaElement | null {
  return openDialog()?.querySelector("textarea") ?? null;
}

function edit(text: string): void {
  const box = postBox();

  if (box === null) {
    throw new Error("No post is open");
  }

  typeInto(box, text);
}

function changes(api: Api): { body: unknown; name: string }[] {
  return api.calls.filter(({ name }) => !name.startsWith("GET"));
}

function pickNetwork(name: string): void {
  const network = openDialog()?.querySelector(`[role="group"] [aria-label^="${name}"]`);

  if (!(network instanceof HTMLButtonElement)) {
    throw new Error(`No version for ${name}`);
  }

  click(network);
}

function otherPosts(): (string | null)[] {
  return [...document.querySelectorAll('[aria-label="Posts from this story"] li')].map(
    ({ textContent }) => textContent,
  );
}

function drafts(): (string | null)[] {
  return [...document.querySelectorAll("section > ul > li")].map(({ textContent }) => textContent);
}

async function generate(from = CLINIC_STORY): Promise<void> {
  const story = [...document.querySelectorAll("article")].find(({ textContent }) =>
    textContent.includes(from.title),
  );
  const button = [...(story?.querySelectorAll("button") ?? [])].at(-1);

  if (button === undefined) {
    throw new Error(`No button for ${from.title}`);
  }

  click(button);
  await wait(0);
}

async function closePost(): Promise<void> {
  click(buttonNamed("Close", openDialog() ?? document));
  await wait(time.ONE_SECOND);
}

function written(
  networks: readonly ContentNetwork[] = ["linkedin", "x"],
): [FakeContent, FakeContent["posts"][number]] {
  const content = new FakeContent(networks);
  return [content, content.add(CLINIC_STORY, { linkedin: LINKEDIN_POST, x: X_POST })];
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime("2026-12-30T09:00:00.000Z");
  followHistory();
});

afterEach(() => {
  toast.dismiss();
  unmountAll();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("generating a post on News", () => {
  it("opens at once beside its story and shows each version as soon as it is written", async () => {
    const content = new FakeContent();
    const api = await openNews(content);
    expect(changes(api)).toEqual([]);

    await generate();
    expect(dialogText()).toContain(CLINIC_STORY.title);
    expect(dialogText()).toContain(WRITING);
    expect(changes(api)).toEqual([
      {
        body: {
          scheduledAt: new Date(2026, 11, 31, 10).toISOString(),
          storyId: CLINIC_STORY.id,
        },
        name: "POST posts",
      },
    ]);
    expect(window.location.search).toBe("?post=post-1");

    content.finish("linkedin", LINKEDIN_POST);
    await wait(NEXT_POLL_MS);
    expect(postText()).toBe(LINKEDIN_POST);
    expect(dialogText()).not.toContain(WRITING);
    expect(buttonNamed("X").getAttribute("aria-busy")).toBe("true");

    content.finish("x", X_POST);
    await wait(NEXT_POLL_MS);
    expect(postText()).toBe(LINKEDIN_POST);
    expect(buttonNamed("X").getAttribute("aria-busy")).toBeNull();
    pickNetwork("X");
    expect(postText()).toBe(X_POST);
  });

  it("shows the dialog before the server has answered", async () => {
    const content = new FakeContent();
    const { answers } = content;
    const answered = Promise.withResolvers<undefined>();
    window.history.replaceState(null, "", "/acme/news");
    mountContentPage(NewsPage, {
      ...answers,
      "POST posts": async (...input) => {
        await answered.promise;
        return answers["POST posts"]?.(...input);
      },
    });
    await wait(time.ONE_SECOND);

    await generate();
    expect(dialogText()).toContain(CLINIC_STORY.title);
    expect(dialogText()).toContain(WRITING);
    expect(window.location.search).toBe("");
    expect(buttonNamed("Writing").disabled).toBe(true);

    answered.resolve(undefined);
    await wait(0);
    expect(window.location.search).toBe("?post=post-1");
  });

  it.each([
    ["is gone", true],
    ["is still shown", false],
  ])(
    "touches no other page's address when Back was pressed before the answer and News %s",
    async (_case, isGone) => {
      const Pages = () => {
        const pathname = navigation.usePathname();
        return isGone && pathname !== "/acme/news" ? null : createElement(NewsPage);
      };
      const content = new FakeContent();
      const { answers } = content;
      const answered = Promise.withResolvers<undefined>();
      window.history.replaceState(null, "", "/acme/leads?status=new");
      window.history.pushState(null, "", "/acme/news");
      mountContentPage(Pages, {
        ...answers,
        "POST posts": async (...input) => {
          await answered.promise;
          return answers["POST posts"]?.(...input);
        },
      });
      await wait(time.ONE_SECOND);

      await generate();
      act(() => window.history.back());
      await wait(0);
      answered.resolve(undefined);
      await wait(time.ONE_SECOND);
      expect(window.location.href).toMatch(/\/acme\/leads\?status=new$/);
      unmountAll();

      content.finish("linkedin", LINKEDIN_POST);
      content.finish("x", X_POST);
      await openContent(content);
      expect(drafts()).toEqual([`${LINKEDIN_POST}LinkedInXClinic Times`]);
    },
  );

  it("leaves the good version alone when only X couldn't be written, and tries X again", async () => {
    const content = new FakeContent();
    const api = await openNews(content);
    await generate();
    content.finish("linkedin", LINKEDIN_POST);
    content.finish("x", null);
    await wait(NEXT_POLL_MS);

    expect(postText()).toBe(LINKEDIN_POST);
    pickNetwork("X");
    expect(postBox()).toBeNull();
    expect(dialogText()).toContain("Huglead couldn't write the X version.");

    click(buttonNamed("Try again"));
    await wait(0);
    expect(changes(api).slice(1)).toEqual([{ body: null, name: "POST write" }]);
    expect(dialogText()).toContain("Writing the X version");
    content.finish("x", X_POST);
    await wait(NEXT_POLL_MS);
    expect(postText()).toBe(X_POST);
    pickNetwork("LinkedIn");
    expect(postText()).toBe(LINKEDIN_POST);
  });

  it("asks for an account first, and connecting one goes on with the same story", async () => {
    const assign = vi.spyOn(window.location, "assign").mockReturnValue();
    const content = new FakeContent([]);
    const api = await openNews(content);

    await generate(DESK_STORY);
    expect(dialogText()).toContain("Connect an account first");
    expect(dialogText()).not.toContain("Generate post");
    click(buttonNamed("Connect X"));
    await wait(0);
    expect(changes(api)).toEqual([
      { body: { network: "x", storyId: DESK_STORY.id }, name: "POST accounts" },
    ]);
    expect(assign).toHaveBeenCalledOnce();
    unmountAll();

    content.accounts = new FakeContent(["x"]).accounts;
    window.history.replaceState(
      null,
      "",
      `/acme/free-content?status=connected&platform=TWITTER&accountId=a&state=s&story=${DESK_STORY.id}`,
    );
    const back = mountContentPage(FreeContentPage, {
      ...content.answers,
      "POST confirm": async () => ({}),
    });
    await wait(time.ONE_SECOND);
    expect(dialogText()).toContain(DESK_STORY.title);
    expect(dialogText()).not.toContain("See all news");
    click(buttonNamed("Generate post", openDialog() ?? document));
    await wait(time.ONE_SECOND);
    expect(changes(back).at(-1)).toMatchObject({
      body: { storyId: DESK_STORY.id },
      name: "POST posts",
    });
    expect(dialogText()).toContain(WRITING);
  });

  it("asks for an account when the last one was disconnected somewhere else", async () => {
    const content = new FakeContent();
    await openNews(content);
    content.accounts = [];

    await generate();
    await wait(time.ONE_SECOND);
    expect(dialogText()).toContain("Connect an account first");
    expect(shownToasts()).toEqual([]);
  });

  it.each([
    [
      refusal(errors.CONTENT_WRITING_LIMIT_REACHED, httpStatus.TOO_MANY_REQUESTS),
      "That's 30 posts written today. Huglead can write more tomorrow.",
    ],
    [refusal("Down", httpStatus.BAD_GATEWAY), "Huglead couldn't start writing. Try again."],
  ])("says why nothing was written", async (refused, line) => {
    const content = new FakeContent();
    await openNews(content);
    content.refusals.push(refused);

    await generate();
    await wait(time.ONE_SECOND);
    expect(openDialog()).toBeNull();
    expect(shownToasts()).toEqual([line]);
    expect(content.posts).toEqual([]);
  });

  it("writes a second post from the same story and lists both beside it", async () => {
    const [content] = written();
    const api = await openNews(content);
    expect(document.querySelectorAll("article button")[0]?.textContent).toBe("Generate another");

    await generate();
    content.finish("linkedin", "Another view of the same fourteen days.");
    content.finish("x", X_POST);
    await wait(NEXT_POLL_MS);
    expect(changes(api)).toHaveLength(1);
    expect(otherPosts()).toEqual([
      "Fourteen days is a lot of…Draft",
      "Another view of the same f…Draft",
    ]);

    click(buttonNamed("Fourteen days is a lot of…Draft"));
    await wait(0);
    expect(postText()).toBe(LINKEDIN_POST);
    expect(window.location.search).toBe("?post=post-1");
  });

  it("offers no writing while the switch is off", async () => {
    const [content] = written();
    content.isOn = false;
    await openNews(content);

    expect(
      [...document.querySelectorAll("article button")].map((one) => one.matches(":disabled")),
    ).toEqual([true, true]);
  });
});

describe("leaving a post on News", () => {
  const Page = () =>
    createElement(
      Fragment,
      null,
      createElement(AppSidebar, {
        activeOrganization: CONTENT_ORGANIZATION,
        collapsed: false,
        mobileOpen: false,
        onNavigate: vi.fn(),
        ref: null,
        updateCards: [],
      }),
      createElement(NewsPage),
    );
  const draftCount = () => document.querySelector('nav a[href="/acme/free-content"]')?.textContent;

  it("says where the new draft is, and the sidebar counts it", async () => {
    const content = new FakeContent();
    content.add(DESK_STORY, { x: X_POST });
    await open(Page, content, "/acme/news");
    expect(draftCount()).toBe("Free content1 draft");

    await generate();
    content.finish("linkedin", LINKEDIN_POST);
    content.finish("x", X_POST);
    await wait(NEXT_POLL_MS);
    await closePost();

    expect(window.location.search).toBe("");
    expect(shownToasts()).toEqual(["Saved in drafts"]);
    expect(draftCount()).toBe("Free content2 drafts");
    click(buttonNamed("See drafts"));
    expect(window.location.pathname).toBe("/acme/free-content");
  });

  it.each([
    [LINKEDIN_POST, "Your post is in drafts"],
    [null, "Huglead couldn't write your post."],
  ])("tells later how the writing ended when it is closed before", async (text, line) => {
    const content = new FakeContent(["linkedin"]);
    await openNews(content);
    await generate();
    await closePost();
    expect(shownToasts()).toEqual([]);

    content.finish("linkedin", text);
    await wait(NEXT_POLL_MS);
    expect(shownToasts()).toEqual([line]);
    click(buttonNamed("Open"));
    await wait(0);
    expect(dialogText()).toContain(CLINIC_STORY.title);
    expect(window.location.search).toBe("?post=post-1");
  });

  it("says nothing about a post that is only read", async () => {
    const [content] = written();
    await openNews(content, "?post=post-1");
    expect(postText()).toBe(LINKEDIN_POST);

    await closePost();
    expect(window.location.href).toMatch(/\/acme\/news$/);
    expect(shownToasts()).toEqual([]);
  });
});

describe("editing a post", () => {
  it("saves while typing, says so, and has the edit after closing it and after a reload", async () => {
    const [content] = written();
    const api = await openContent(content, "?post=post-1");

    edit("Shorter.");
    await wait(AUTOSAVE_MS);
    expect(changes(api)).toEqual([{ body: { text: "Shorter." }, name: "PATCH linkedin" }]);
    expect(dialogText()).toContain("Saved");

    edit("Shorter still.");
    await closePost();
    expect(drafts()).toEqual(["Shorter still.LinkedInXClinic Times"]);
    unmountAll();
    await openContent(content, "?post=post-1");
    expect(postText()).toBe("Shorter still.");
  });

  it("is saved as soon as the server has it, while the list of posts can't be loaded", async () => {
    const [content] = written();
    const { answers } = content;
    let isListed = true;
    window.history.replaceState(null, "", "/acme/free-content?post=post-1");
    const api = mountContentPage(FreeContentPage, {
      ...answers,
      "GET posts": async (...input) =>
        isListed ? answers["GET posts"]?.(...input) : refusal("Down", httpStatus.BAD_GATEWAY),
    });
    await wait(time.ONE_SECOND);
    isListed = false;

    edit("Shorter.");
    await wait(AUTOSAVE_MS);
    expect(dialogText()).toContain("Saved");
    edit("Shorter still.");
    await wait(AUTOSAVE_MS);
    expect(dialogText()).toContain("Saved");
    click(buttonNamed("Remove the story link"));
    await wait(0);
    click(buttonNamed("Add story link"));
    await wait(0);
    click(buttonNamed("Discard"));
    await wait(0);
    expect(changes(api)).toEqual([
      { body: { text: "Shorter." }, name: "PATCH linkedin" },
      { body: { text: "Shorter still." }, name: "PATCH linkedin" },
      { body: { hasStoryLink: false }, name: "PATCH post-1" },
      { body: { hasStoryLink: true }, name: "PATCH post-1" },
      { body: null, name: "DELETE post-1" },
    ]);
  });

  it("keeps the words when saving fails, says so and tries again by itself", async () => {
    const [content] = written();
    const api = await openContent(content, "?post=post-1");
    content.refusals.push(
      refusal("Down", httpStatus.BAD_GATEWAY),
      refusal("Down", httpStatus.BAD_GATEWAY),
    );

    edit("Kept.");
    await wait(AUTOSAVE_MS);
    expect(openDialog()?.querySelector('[role="alert"]')?.textContent).toBe(
      "Not saved. Trying again.",
    );
    expect(postText()).toBe("Kept.");
    await wait(5 * time.ONE_SECOND);
    expect(dialogText()).toContain("Not saved. Trying again.");
    await wait(5 * time.ONE_SECOND);
    expect(dialogText()).not.toContain("Not saved");
    expect(dialogText()).toContain("Saved");
    expect(changes(api).map(({ body }) => body)).toEqual([
      { text: "Kept." },
      { text: "Kept." },
      { text: "Kept." },
    ]);
  });

  it("offers the story link on LinkedIn only", async () => {
    const [content] = written();
    const api = await openContent(content, "?post=post-1");
    expect(dialogText()).toContain("clinictimes.example");

    click(buttonNamed("Remove the story link"));
    await wait(0);
    expect(dialogText()).not.toContain("clinictimes.example");
    click(buttonNamed("Add story link"));
    await wait(0);
    expect(dialogText()).toContain("clinictimes.example");
    expect(changes(api).map(({ body }) => body)).toEqual([
      { hasStoryLink: false },
      { hasStoryLink: true },
    ]);

    pickNetwork("X");
    expect(dialogText()).not.toContain("clinictimes.example");
    expect(dialogText()).not.toContain("story link");
    expect(dialogText()).not.toContain("without working links");
    edit("Read clinictimes.example/story");
    expect(dialogText()).toContain("X posts go out without working links.");
  });

  it("puts the story link back when removing it fails", async () => {
    const [content] = written();
    await openContent(content, "?post=post-1");
    content.refusals.push(refusal("Down", httpStatus.BAD_GATEWAY));

    click(buttonNamed("Remove the story link"));
    await wait(0);
    expect(dialogText()).toContain("clinictimes.example");
    expect(shownToasts()).toEqual(["The story link wasn't removed. Try again."]);
  });

  it("marks an X text that is too long, and keeps it", async () => {
    const [content] = written();
    await openContent(content, "?post=post-1");
    pickNetwork("X");

    edit("a".repeat(281));
    expect(dialogText()).toContain("281/280");
    await wait(AUTOSAVE_MS);
    expect(content.posts[0]?.versions.get("x")?.text).toHaveLength(281);
  });

  it("writes the version of a network that was connected later", async () => {
    const content = new FakeContent();
    content.add(CLINIC_STORY, { linkedin: LINKEDIN_POST });
    const api = await openContent(content, "?post=post-1");

    pickNetwork("X");
    expect(dialogText()).not.toContain("couldn't write");
    content.refusals.push(refusal(errors.CONTENT_ACCOUNT_REQUIRED, httpStatus.CONFLICT));
    click(buttonNamed("Write the X version"));
    await wait(0);
    expect(shownToasts()).toEqual(["X isn't connected any more. Connect it first."]);
    click(buttonNamed("Write the X version"));
    await wait(0);
    expect(changes(api).map(({ name }) => name)).toEqual(["POST write", "POST write"]);
    expect(dialogText()).toContain("Writing the X version");
  });
});

describe("discarding a post", () => {
  it("takes it away at once, and Undo brings it back with its last edit", async () => {
    const [content] = written();
    const api = await openContent(content, "?post=post-1");
    edit("One more word.");

    click(buttonNamed("Discard"));
    await wait(time.ONE_SECOND);
    expect(openDialog()).toBeNull();
    expect(drafts()).toEqual([]);
    expect(shownToasts()).toEqual(["Post discarded"]);
    expect(changes(api).map(({ name }) => name)).toEqual(["PATCH linkedin", "DELETE post-1"]);

    content.refusals.push(refusal("Down", httpStatus.BAD_GATEWAY));
    click(buttonNamed("Undo"));
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toContain("The post didn't come back.");
    click(buttonNamed("Try again"));
    await wait(time.ONE_SECOND);
    expect(drafts()).toEqual(["One more word.LinkedInXClinic Times"]);
  });

  it("puts it back when discarding fails", async () => {
    const [content] = written();
    await openContent(content, "?post=post-1");
    content.refusals.push(refusal("Down", httpStatus.BAD_GATEWAY));

    click(buttonNamed("Discard"));
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toEqual(["The post wasn't discarded. Try again."]);
    expect(drafts()).toHaveLength(1);
  });
});

describe("the open post in the address", () => {
  const router: NextRouter = {
    asPath: "",
    back: vi.fn(),
    basePath: "",
    beforePopState: vi.fn(),
    events: { emit: vi.fn(), off: vi.fn(), on: vi.fn() },
    forward: vi.fn(),
    isFallback: false,
    isLocaleDomain: false,
    isPreview: false,
    isReady: true,
    pathname: "",
    prefetch: vi.fn(),
    push: vi.fn(),
    query: {},
    reload: vi.fn(),
    replace: vi.fn(),
    route: "",
  };
  const Page = () =>
    createElement(RouterContext, { value: router }, createElement(FreeContentPage));

  it("opens from its card and closes with Back", async () => {
    const [content] = written();
    await open(Page, content, "/acme/free-content");

    click(document.querySelector<HTMLElement>("section > ul a") ?? document.body);
    await wait(time.ONE_SECOND);
    expect(window.location.search).toBe("?post=post-1");
    expect(postText()).toBe(LINKEDIN_POST);
    act(() => window.history.back());
    await wait(time.ONE_SECOND);
    expect(openDialog()).toBeNull();
  });

  it("steps through the drafts with its buttons and the arrow keys, but not while typing", async () => {
    const [content] = written();
    content.add(DESK_STORY, { linkedin: "Second." });
    content.add(DESK_STORY, { linkedin: "Third." });
    await openContent(content, "?post=post-2");
    expect(postText()).toBe("Second.");

    act(() => buttonNamed("Previous post").focus());
    click(buttonNamed("Previous post"));
    await wait(0);
    expect(postText()).toBe("Third.");
    expect(document.activeElement).toBe(buttonNamed("Previous post"));
    expect(buttonNamed("Previous post").getAttribute("aria-disabled")).toBe("true");
    press("ArrowRight");
    await wait(0);
    press("ArrowRight");
    await wait(0);
    expect(postText()).toBe(LINKEDIN_POST);
    act(() => postBox()?.focus());
    press("ArrowLeft");
    await wait(0);
    expect(postText()).toBe(LINKEDIN_POST);
    expect(window.location.search).toBe("?post=post-1");
  });

  it("says so when the post is no longer there", async () => {
    await openContent(new FakeContent(), "?post=post-7");

    expect(dialogText()).toBe("PostThis post is no longer here.");
    await closePost();
    expect(window.location.search).toBe("");
  });

  it("can be loaded again after a failure", async () => {
    const [content] = written();
    const { answers } = content;
    let isDown = true;
    window.history.replaceState(null, "", "/acme/free-content?post=post-1");
    mountContentPage(FreeContentPage, {
      ...answers,
      "GET post-1": async (...input) =>
        isDown ? refusal("Down", httpStatus.BAD_GATEWAY) : answers["GET post-1"]?.(...input),
    });
    await wait(time.ONE_MINUTE);
    expect(dialogText()).toContain("We couldn't load this post.");

    isDown = false;
    click(buttonNamed("Try again"));
    await wait(time.ONE_SECOND);
    expect(postText()).toBe(LINKEDIN_POST);
  });
});

describe("Free content with drafts", () => {
  it("shows how each draft starts, and which ones aren't written", async () => {
    const [content] = written();
    content.add(DESK_STORY, { linkedin: null, x: null });
    content.add(DESK_STORY, { x: X_POST });
    await openContent(content);

    expect(document.querySelector("section h2")?.textContent).toBe("Drafts 3");
    expect(drafts()).toEqual([
      `${X_POST}XThe Ledger`,
      `${DESK_STORY.title}Not written`,
      `${LINKEDIN_POST}LinkedInXClinic Times`,
    ]);
    const start = [...document.querySelectorAll("a")].find(
      ({ textContent }) => textContent === "New post",
    );
    expect(start?.getAttribute("href")).toBe("/acme/news");
  });

  it("keeps the drafts in sight without an account, and asks for one", async () => {
    const [content] = written();
    content.accounts = [];
    await openContent(content);

    expect(document.body.textContent).toContain("No account is connected.");
    expect(drafts()).toHaveLength(1);
    click(buttonNamed("Connect an account"));
    expect(dialogText()).toContain("Accounts");
    expect(buttonNamed("Connect LinkedIn")).toBeDefined();
  });

  it("starts the first post with the top story, right after an account is connected", async () => {
    const content = new FakeContent(["linkedin"]);
    const api = await openContent(content);
    expect(document.body.textContent).toContain("No posts yet");
    click(buttonNamed("Accounts"));
    await wait(time.ONE_SECOND);
    expect(dialogText()).toContain(CLINIC_STORY.title);
    expect(dialogText()).toContain("See all news");

    click(buttonNamed("Start with this story"));
    await wait(time.ONE_SECOND);
    expect(changes(api).map(({ name }) => name)).toEqual(["POST posts"]);
    expect(dialogText()).toContain(WRITING);
  });

  it("can load the drafts again after a failure", async () => {
    const [content] = written();
    const { answers } = content;
    let isDown = true;
    window.history.replaceState(null, "", "/acme/free-content");
    mountContentPage(FreeContentPage, {
      ...answers,
      "GET posts": async (...input) =>
        isDown ? refusal("Down", httpStatus.BAD_GATEWAY) : answers["GET posts"]?.(...input),
    });
    await wait(time.ONE_MINUTE);
    expect(document.body.textContent).toContain("We couldn't load your drafts.");

    isDown = false;
    click(buttonNamed("Try again"));
    await wait(time.ONE_SECOND);
    expect(drafts()).toHaveLength(1);
  });
});
