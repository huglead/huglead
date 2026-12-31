// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreeContentPage } from "../../src/components/content/FreeContentPage";
import { FakeContent } from "../support/content-api";
import { CLINIC_STORY, contentAccount, DESK_STORY } from "../support/content-fixture";
import {
  AUTOSAVE_MS,
  changes,
  closePost,
  dialogText,
  discardPost,
  drafts,
  edit,
  mountContentPage,
  NEXT_POLL_MS,
  openContent,
  openDialog,
  openNews,
  pickNetwork,
  pickOption,
  postBox,
  postText,
  pressPost,
  shownToasts,
  tileLabels,
  tiles,
} from "../support/content-page";
import { buttonNamed, click, unmountAll, wait } from "../support/dom";
import { followHistory } from "../support/navigation";
import { refusal } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

vi.mock("next/navigation", async () => (await import("../support/navigation")).navigation);

const LINKEDIN_POST = "Fourteen days is a lot of empty chairs.";
const X_POST = "Fourteen empty days. Remind them twice.";
const LIVE_POST = "https://www.linkedin.com/feed/update/1";
const EARLIER = "2026-12-08T10:00:00.000Z";

type FakePost = FakeContent["posts"][number];

function written(): [FakeContent, FakePost] {
  const content = new FakeContent();
  return [content, content.add(CLINIC_STORY, { linkedin: LINKEDIN_POST, x: X_POST })];
}

function sent(content: FakeContent): (string | null)[] {
  return content.posts.map(({ status }) => status);
}

let isCalm = true;

beforeEach(() => {
  isCalm = true;
  vi.useFakeTimers();
  vi.setSystemTime("2026-12-30T09:00:00.000Z");
  followHistory();
  vi.spyOn(window, "matchMedia").mockImplementation((media) =>
    Object.assign(new EventTarget(), {
      addListener: vi.fn(),
      matches: isCalm && media.includes("reduce"),
      media,
      onchange: null,
      removeListener: vi.fn(),
    }),
  );
});

afterEach(() => {
  toast.dismiss();
  unmountAll();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("posting now", () => {
  it("asks for a second press, then lands on today before the server answers", async () => {
    const [content, post] = written();
    const { answers } = content;
    const answered = Promise.withResolvers<undefined>();
    window.history.replaceState(null, "", "/acme/free-content?post=post-1");
    const api = mountContentPage(FreeContentPage, {
      ...answers,
      "POST publish": async (...input) => {
        await answered.promise;
        return answers["POST publish"]?.(...input);
      },
    });
    await wait(time.ONE_SECOND);

    await pickOption("Post now");
    expect(dialogText()).toContain("Goes out right away");
    expect(document.activeElement).toBe(buttonNamed("Post"));
    expect(openDialog()).not.toBeNull();
    expect(changes(api)).toEqual([]);

    click(buttonNamed("Post"));
    await wait(time.ONE_SECOND);
    expect(openDialog()).toBeNull();
    expect(drafts()).toEqual([]);
    expect(tileLabels()).toEqual([
      expect.stringMatching(/^Posting, Today, .+, LinkedIn and X: Fourteen days/),
    ]);
    expect(document.activeElement).toBe(tiles()[0]);
    expect(sent(content)).toEqual(["draft"]);

    answered.resolve(undefined);
    await wait(NEXT_POLL_MS);
    expect(shownToasts()).toEqual([]);
    content.settle("linkedin", { state: "posted" }, post);
    content.settle("x", { state: "posted" }, post);
    await wait(NEXT_POLL_MS);
    expect(shownToasts()).toEqual(["Posted to LinkedIn and X"]);
    expect(tileLabels()).toEqual([expect.stringMatching(/^Posted, Today, /)]);
    expect(changes(api)).toEqual([{ body: null, name: "POST publish" }]);
  });

  it("saves the last edit and the story link first, and sends once for two clicks", async () => {
    const [content] = written();
    const api = await openContent(content, "?post=post-1");
    click(buttonNamed("Remove the story link"));
    edit("Last words.");
    await pickOption("Post now");

    const post = buttonNamed("Post");
    click(post);
    click(post);
    await wait(time.ONE_SECOND);
    expect(changes(api)).toEqual([
      { body: { hasStoryLink: false }, name: "PATCH post-1" },
      { body: { text: "Last words." }, name: "PATCH linkedin" },
      { body: null, name: "POST publish" },
    ]);
  });

  it("stays a draft while the last edit can't be saved", async () => {
    const [content] = written();
    const api = await openContent(content, "?post=post-1");
    edit("Kept.");
    content.refusals.push(
      refusal("Down", httpStatus.BAD_GATEWAY),
      refusal("Down", httpStatus.BAD_GATEWAY),
    );

    await pressPost();
    expect(shownToasts()).toEqual([
      "Your last change isn't saved yet, so the post didn't go out. Try again.",
    ]);
    expect(postText()).toBe("Kept.");
    expect(changes(api).map(({ name }) => name)).toEqual(["PATCH linkedin", "PATCH linkedin"]);
    expect(sent(content)).toEqual(["draft"]);
  });

  it.each([
    ["X", "a".repeat(283), "The X version is 3 characters too long"],
    ["X", "a".repeat(281), "The X version is 1 character too long"],
    ["LinkedIn", " ", "The LinkedIn version is empty"],
  ])("doesn't go out when the %s version isn't right, and shows it", async (name, text, line) => {
    const [content] = written();
    const api = await openContent(content, "?post=post-1");
    pickNetwork(name);
    edit(text);
    await wait(AUTOSAVE_MS);
    pickNetwork(name === "X" ? "LinkedIn" : "X");

    await pressPost();
    expect(shownToasts()).toEqual([line]);
    expect(postText()).toBe(text);
    expect(changes(api).map((change) => change.name)).not.toContain("POST publish");
  });

  it("waits for a version that is still being written", async () => {
    const [content] = written();
    content.settle("x", { state: "writing", text: "" });
    await openContent(content, "?post=post-1");

    await pressPost();
    expect(shownToasts()).toEqual(["The X version is still being written"]);
    expect(sent(content)).toEqual(["draft"]);
  });

  it("says that it goes out without a version that couldn't be written, and does", async () => {
    const content = new FakeContent();
    content.add(CLINIC_STORY, { linkedin: LINKEDIN_POST, x: null });
    await openContent(content, "?post=post-1");
    pickNetwork("X");
    expect(dialogText()).toContain(
      "Huglead couldn't write the X version. The post goes out without it.",
    );

    await pressPost();
    await wait(time.ONE_SECOND);
    expect(tileLabels()).toEqual([expect.stringMatching(/^Posting, Today, .+, LinkedIn: /)]);
  });

  it.each([
    [
      "nothing is written",
      (content: FakeContent) => content.settle("linkedin", { state: "failed" }),
    ],
    ["no account is connected", (content: FakeContent) => (content.accounts = [])],
    ["the switch is off", (content: FakeContent) => (content.isOn = false)],
  ])("is off while %s", async (_case, prepare) => {
    const content = new FakeContent(["linkedin"]);
    content.add(CLINIC_STORY, { linkedin: LINKEDIN_POST });
    prepare(content);
    await openContent(content, "?post=post-1");

    expect(buttonNamed("Schedule").disabled).toBe(true);
    await expect(pickOption("Post now")).resolves.toBeUndefined();
    expect(dialogText()).not.toContain("Goes out right away");
  });

  it("starts over with every post that is opened", async () => {
    const [content] = written();
    content.add(DESK_STORY, { x: X_POST });
    await openContent(content, "?post=post-1");
    await pickOption("Post now");
    expect(buttonNamed("Post")).toBeDefined();

    click(buttonNamed("Previous post"));
    await wait(0);
    expect(buttonNamed("Schedule")).toBeDefined();
  });

  it("flies to its day, unless less motion is asked for", async () => {
    isCalm = false;
    const animate = vi.spyOn(Element.prototype, "animate");
    const [content] = written();
    await openContent(content, "?post=post-1");

    await pressPost();
    const flyers = () => document.querySelectorAll('body > [aria-hidden="true"][inert] > a');
    expect(flyers()[0]?.textContent).toBe(tiles()[0]?.textContent);
    animate.mock.results.forEach(({ value }) => value.finish());
    await wait(0);
    expect(flyers()).toHaveLength(0);
  });

  it("shows its day, and the browser doesn't scroll back when it leaves the post", async () => {
    const [content] = written();
    await openContent(content);
    click(document.querySelector<HTMLElement>("section > ul a") ?? document.body);
    await wait(time.ONE_SECOND);
    const comeIntoView = vi.spyOn(Element.prototype, "scrollIntoView");

    await pressPost();
    expect(window.location.search).toBe("");
    expect(comeIntoView.mock.contexts).toEqual(tiles());
    expect(window.history.scrollRestoration).toBe("manual");
    await wait(time.ONE_SECOND);
    expect(window.history.scrollRestoration).toBe("auto");
  });

  it("leaves the scrolling to the browser again when the page is left right after a post", async () => {
    const [content] = written();
    await openContent(content);
    click(document.querySelector<HTMLElement>("section > ul a") ?? document.body);
    await wait(time.ONE_SECOND);

    click(buttonNamed("Close"));
    await wait(200);
    expect(window.history.scrollRestoration).toBe("manual");
    unmountAll();
    expect(window.history.scrollRestoration).toBe("auto");
  });

  it("goes from News to its day on the calendar", async () => {
    const [content] = written();
    const api = await openNews(content, "?post=post-1");

    await pressPost();
    expect(window.location.href).toMatch(/\/acme\/free-content$/);
    unmountAll();
    await openContent(content);
    expect(changes(api).map(({ name }) => name)).toEqual(["POST publish"]);
    expect(document.activeElement).toBe(tiles()[0]);
  });
});

describe("a refused press", () => {
  it.each([
    [errors.CONTENT_ACCOUNT_REQUIRED, "No account is connected, so the post didn't go out."],
    [errors.CONTENT_NOT_READY, "The post didn't go out. Try again."],
    [errors.CONTENT_OFF, "Social posts are off, so the post didn't go out."],
  ])("with %s takes the tile away again and says why", async (code, line) => {
    const [content] = written();
    await openContent(content, "?post=post-1");
    content.refusals.push(refusal(code, httpStatus.CONFLICT));

    await pressPost();
    await wait(time.ONE_SECOND);
    expect(tiles()).toEqual([]);
    expect(drafts()).toEqual([`${LINKEDIN_POST}LinkedInXClinic Times`]);
    expect(shownToasts()).toEqual([line]);
    click(buttonNamed("Open"));
    await wait(0);
    expect(postText()).toBe(LINKEDIN_POST);
    expect(buttonNamed("Schedule")).toBeDefined();
  });

  it("names the version somebody changed meanwhile", async () => {
    const [content] = written();
    await openContent(content, "?post=post-1");
    content.settle("x", { text: "a".repeat(290) });
    content.refusals.push(refusal(errors.CONTENT_NOT_READY, httpStatus.CONFLICT));

    await pressPost();
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toEqual(["The X version is 10 characters too long"]);
  });

  it("because somebody else posted it says so, and shows it on its day", async () => {
    const [content, post] = written();
    await openContent(content, "?post=post-1");
    content.publish(post);
    content.refusals.push(refusal(errors.CONTENT_ALREADY_OUT, httpStatus.CONFLICT));

    await pressPost();
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toEqual(["This post is already going out"]);
    expect(tileLabels()).toEqual([expect.stringMatching(/^Posting, Today, /)]);
  });

  it("is none when only the answer got lost", async () => {
    const [content, post] = written();
    const { answers } = content;
    window.history.replaceState(null, "", "/acme/free-content?post=post-1");
    mountContentPage(FreeContentPage, {
      ...answers,
      "POST publish": async () => {
        content.publish(post);
        throw new TypeError("Failed to fetch");
      },
    });
    await wait(time.ONE_SECOND);

    await pressPost();
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toEqual([]);
    content.settle("linkedin", { state: "posted" }, post);
    content.settle("x", { state: "posted" }, post);
    await wait(NEXT_POLL_MS);
    expect(shownToasts()).toEqual(["Posted to LinkedIn and X"]);
  });
});

describe("a post that didn't reach every network", () => {
  it("says what happened, and sends the failed version alone again", async () => {
    const [content, post] = written();
    const api = await openContent(content, "?post=post-1");
    await pressPost();
    await wait(time.ONE_SECOND);
    content.settle("x", { state: "posted" }, post);
    content.settle(
      "linkedin",
      { failure: "refused", failureDetail: "Duplicate content.", state: "not_sent" },
      post,
    );
    await wait(NEXT_POLL_MS);
    expect(shownToasts()).toEqual(["Posted to X. LinkedIn didn't take it."]);
    expect(tileLabels()).toEqual([expect.stringMatching(/^Partly posted, Today, /)]);

    click(buttonNamed("Open"));
    await wait(time.ONE_SECOND);
    expect(openDialog()?.querySelector('[role="note"]')?.textContent).toBe(
      "LinkedIn didn't take this post. Change it, then try again.Duplicate content.",
    );
    expect(dialogText()).toContain("Partly posted");
    expect(buttonNamed("LinkedIn, not posted")).toBeDefined();

    edit("Another opening.");
    click(buttonNamed("Try again"));
    await wait(time.ONE_SECOND);
    expect(changes(api).slice(-2)).toEqual([
      { body: { text: "Another opening." }, name: "PATCH linkedin" },
      { body: null, name: "POST send" },
    ]);
    expect(postBox()).toBeNull();
    expect(dialogText()).toContain("Posting");
    content.settle("linkedin", { state: "posted" }, post);
    await wait(NEXT_POLL_MS);
    expect(shownToasts()).toContain("Posted to LinkedIn");
    expect(dialogText()).not.toContain("Partly posted");
  });

  it("says when nothing went out", async () => {
    const [content, post] = written();
    await openContent(content, "?post=post-1");
    await pressPost();
    content.settle("linkedin", { failure: "unavailable", state: "not_sent" }, post);
    content.settle("x", { failure: "unavailable", state: "not_sent" }, post);
    await wait(NEXT_POLL_MS);

    expect(shownToasts()).toEqual(["The post didn't go out."]);
    expect(tileLabels()).toEqual([expect.stringMatching(/^Didn't go out, Today, /)]);
    click(buttonNamed("Open"));
    await wait(time.ONE_SECOND);
    expect(dialogText()).toContain("This didn't reach LinkedIn. Try again.");
    content.refusals.push(refusal(errors.CONTENT_ACCOUNT_REQUIRED, httpStatus.CONFLICT));
    click(buttonNamed("Try again"));
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toContain("LinkedIn isn't connected any more. Connect it first.");
    expect(buttonNamed("Try again").disabled).toBe(false);
  });

  it("is discarded in the same place as a draft, and Undo brings it back as it was", async () => {
    const content = new FakeContent();
    content.addOut(CLINIC_STORY, EARLIER, {
      linkedin: { failure: "refused", state: "not_sent" },
      x: { failure: "unavailable", state: "not_sent" },
    });
    const api = await openContent(content, "?post=post-1");
    edit("Another opening.");
    await discardPost();

    expect(changes(api).map(({ name }) => name)).toEqual(["PATCH linkedin", "DELETE post-1"]);
    expect(openDialog()).toBeNull();
    expect(tiles()).toEqual([]);
    expect(shownToasts()).toEqual(["Post discarded"]);
    click(buttonNamed("Undo"));
    await wait(time.ONE_SECOND);
    expect(tileLabels()).toEqual([
      expect.stringMatching(/^Didn't go out, Tue, Dec 8, .+: Another opening\.$/),
    ]);
    expect(drafts()).toEqual([]);
    expect(shownToasts()).toEqual([]);
  });

  it.each(["posted", "unsure"] as const)(
    "isn't discarded when a network's version is %s",
    async (state) => {
      const content = new FakeContent();
      content.addOut(CLINIC_STORY, EARLIER, { linkedin: { state: "not_sent" }, x: { state } });
      await openContent(content, "?post=post-1");

      expect(buttonNamed("Try again").disabled).toBe(false);
      expect(openDialog()?.querySelector('[aria-label="More options"]')).toBeNull();
    },
  );

  it("says when it came back to the drafts by itself", async () => {
    const [content, post] = written();
    await openContent(content, "?post=post-1");
    await pressPost();
    await wait(time.ONE_SECOND);
    post.status = "draft";
    content.settle("linkedin", { state: "ready" }, post);
    content.settle("x", { state: "ready" }, post);

    await wait(NEXT_POLL_MS);
    expect(shownToasts()).toEqual(["The post didn't go out. It's back in your drafts."]);
    expect(drafts()).toHaveLength(1);
  });

  it("asks for a new login first, and offers another try once that is done", async () => {
    const assign = vi.spyOn(window.location, "assign").mockReturnValue();
    const content = new FakeContent();
    content.accounts = [contentAccount("linkedin", { status: "signed_out" }), contentAccount("x")];
    content.addOut(CLINIC_STORY, EARLIER, {
      linkedin: { failure: "signed_out", state: "not_sent", text: LINKEDIN_POST },
    });
    const api = await openContent(content, "?post=post-1");
    expect(dialogText()).toContain(
      "LinkedIn needs you to sign in again. Reconnect it, then try again.",
    );
    expect(buttonNamed("Try again").disabled).toBe(true);

    click(buttonNamed("Reconnect"));
    await wait(0);
    expect(changes(api)).toEqual([{ body: { network: "linkedin" }, name: "POST accounts" }]);
    expect(assign).toHaveBeenCalledOnce();
    unmountAll();

    content.accounts = new FakeContent().accounts;
    await openContent(content, "?post=post-1");
    expect(dialogText()).toContain(
      "This didn't reach LinkedIn. It's connected again now, so try again.",
    );
    click(buttonNamed("Try again"));
    await wait(0);
    expect(dialogText()).toContain("Posting");
  });

  it("tells to check the network when nobody can say, and offers no other try", async () => {
    const content = new FakeContent();
    content.addOut(CLINIC_STORY, EARLIER, { linkedin: { state: "unsure" } });
    await openContent(content, "?post=post-1");

    expect(dialogText()).toContain(
      "Huglead couldn't find out if this went out. Check LinkedIn before you post it again.",
    );
    expect(dialogText()).toContain("Not confirmed");
    expect(dialogText()).toMatch(/Tried Tue, Dec 8, /);
    expect(dialogText()).not.toContain("Try again");
    expect(postBox()).toBeNull();
  });
});

describe("a post that is out", () => {
  it("can only be read, and links to the live post", async () => {
    const content = new FakeContent();
    content.addOut(CLINIC_STORY, EARLIER, {
      linkedin: { postUrl: LIVE_POST, text: "As it was sent." },
      x: {},
    });
    await openContent(content, "?post=post-1");

    expect(dialogText()).toContain("As it was sent.");
    expect(dialogText()).toContain("clinictimes.example");
    expect(dialogText()).toMatch(/Posted Tue, Dec 8, /);
    expect(postBox()).toBeNull();
    expect(
      [...(openDialog()?.querySelectorAll("a[target=_blank]") ?? [])].map((link) => [
        link.textContent,
        link.getAttribute("href"),
      ]),
    ).toContainEqual(["See it on LinkedIn", LIVE_POST]);
    expect(
      [...document.querySelectorAll("button")].map(({ textContent }) => textContent),
    ).not.toContain("Try again");

    pickNetwork("X");
    expect(dialogText()).not.toContain("See it on");
    expect(dialogText()).not.toContain("clinictimes.example");
  });

  it("takes no edit that comes too late, and shows the words that were sent", async () => {
    const [content, post] = written();
    const api = await openContent(content, "?post=post-1");
    content.publish(post);
    content.refusals.push(refusal(errors.CONTENT_ALREADY_OUT, httpStatus.CONFLICT));

    edit("Too late.");
    await wait(time.ONE_MINUTE);
    expect(changes(api)).toHaveLength(1);
    expect(shownToasts()).toEqual([]);
    expect(dialogText()).toContain(LINKEDIN_POST);
    expect(postBox()).toBeNull();
  });

  it.each([
    ["Remove the story link", "PATCH post-1"],
    ["Discard", "DELETE post-1"],
  ])("refuses '%s' from a page that is behind", async (name, change) => {
    const [content, post] = written();
    const api = await openContent(content, "?post=post-1");
    content.publish(post);
    content.refusals.push(refusal(errors.CONTENT_ALREADY_OUT, httpStatus.CONFLICT));

    if (name === "Discard") {
      await pickOption(name);
    } else {
      click(buttonNamed(name));
    }

    await wait(time.ONE_SECOND);
    expect(changes(api).map((one) => one.name)).toEqual([change]);
    expect(shownToasts()).toEqual(["This post is already going out"]);
    expect(tileLabels()).toEqual([expect.stringMatching(/^Posting, Today, /)]);
  });
});

describe("the calendar", () => {
  function month(): string | null | undefined {
    return document.querySelector('h2[aria-live="polite"]')?.textContent;
  }

  function withPosts(): FakeContent {
    const content = new FakeContent();
    content.addOut(CLINIC_STORY, "2026-11-20T10:00:00.000Z", { x: { text: "First." } });
    content.addOut(DESK_STORY, EARLIER, { x: { text: "Second." } });
    content.addOut(DESK_STORY, "2026-12-09T10:00:00.000Z", { x: { text: "Third." } });
    return content;
  }

  it("shows the story's photo only on a post that carries its link", async () => {
    const content = new FakeContent();
    content.addOut(CLINIC_STORY, EARLIER, { linkedin: { text: "With a link." }, x: {} });
    content.addOut(CLINIC_STORY, "2026-12-09T10:00:00.000Z", { x: { text: "Only words." } });
    await openContent(content);
    const [withLink, onlyWords] = tiles();

    expect(withLink?.querySelector("img")).not.toBeNull();
    expect(onlyWords?.querySelector("img")).toBeNull();
    expect(onlyWords?.textContent).toContain("Only words.");
  });

  it("shows a month, and goes to others and back to today", async () => {
    await openContent(withPosts());
    expect(month()).toBe("December 2026");
    expect(tileLabels()).toEqual([
      expect.stringMatching(/^Posted, Tue, Dec 8, .+, X: Second\.$/),
      expect.stringMatching(/^Posted, Wed, Dec 9, .+, X: Third\.$/),
    ]);

    click(buttonNamed("Next month"));
    expect(month()).toBe("January 2027");
    expect(tiles()).toEqual([]);
    expect(document.body.textContent).toContain("No posts in January");
    click(buttonNamed("Previous month"));
    click(buttonNamed("Previous month"));
    expect(month()).toBe("November 2026");
    expect(tiles()).toHaveLength(1);
    click(buttonNamed("Today"));
    expect(month()).toBe("December 2026");
  });

  it("is stepped through in order, follows along and gives the focus back", async () => {
    const content = withPosts();
    content.add(CLINIC_STORY, { x: X_POST });
    await openContent(content);
    click(tiles()[0] ?? document.body);
    await wait(time.ONE_SECOND);
    expect(dialogText()).toContain("Second.");

    click(buttonNamed("Next post"));
    await wait(0);
    expect(dialogText()).toContain("Third.");
    expect(buttonNamed("Next post").getAttribute("aria-disabled")).toBe("true");
    click(buttonNamed("Previous post"));
    await wait(0);
    click(buttonNamed("Previous post"));
    await wait(0);
    expect(dialogText()).toContain("First.");
    expect(month()).toBe("November 2026");

    await closePost();
    expect(document.activeElement).toBe(tiles()[0]);
  });
});
