// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import { act } from "react";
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
  drafts,
  edit,
  mountContentPage,
  NEXT_POLL_MS,
  openContent,
  openDialog,
  openNews,
  pickOption,
  postText,
  pressPost,
  shownToasts,
  tileLabels,
  tiles,
} from "../support/content-page";
import { buttonNamed, click, clickWithMouse, press, unmountAll, wait } from "../support/dom";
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
const NOW = new Date(2026, 11, 30, 9);
const TOMORROW = new Date(2026, 11, 31, 10).toISOString();
const NEXT_WEEK = new Date(2027, 0, 6, 10).toISOString();
const OFF = "Social posts are off. No news comes in, and scheduled posts wait.";

type FakePost = FakeContent["posts"][number];

function written(): [FakeContent, FakePost] {
  const content = new FakeContent();
  const post = content.add(CLINIC_STORY, { linkedin: LINKEDIN_POST, x: X_POST });
  post.scheduledAt = TOMORROW;

  return [content, post];
}

function scheduled(at = TOMORROW): [FakeContent, FakePost] {
  const [content, post] = written();
  content.schedule(post, at);

  return [content, post];
}

function picker(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[aria-label="Pick a day and time"]');

  if (found === null) {
    throw new Error("The picker isn't open");
  }

  return found;
}

async function openPicker(shown: string): Promise<void> {
  click(buttonNamed(shown));
  await wait(time.ONE_SECOND);
}

function pickDay(name: string): void {
  click(buttonNamed(name, picker()));
}

async function pickTime(name: string): Promise<void> {
  click(picker().querySelector<HTMLElement>('[role="combobox"]') ?? picker());
  await wait(time.ONE_SECOND);
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    ({ textContent }) => textContent === name,
  );
  click(option ?? picker());
  await wait(time.ONE_SECOND);
}

async function pickWithMouse(name: string): Promise<void> {
  await clickWithMouse(buttonNamed("More options"));
  await wait(time.ONE_SECOND);
  const option = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    ({ textContent }) => textContent === name,
  );
  await clickWithMouse(option ?? document.body);
  await wait(time.ONE_SECOND);
}

function note(): string | null {
  return document.querySelector('[role="note"]')?.textContent ?? null;
}

function freeContentSwitch(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[role="switch"][aria-label="Social posts"]');

  if (found === null) {
    throw new Error("No switch");
  }

  return found;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  followHistory();
  vi.spyOn(window, "matchMedia").mockImplementation((media) =>
    Object.assign(new EventTarget(), {
      addListener: vi.fn(),
      matches: media.includes("reduce"),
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

describe("scheduling", () => {
  it("closes the dialog and shows the post on its day before the server answers", async () => {
    const [content] = written();
    const { answers } = content;
    const answered = Promise.withResolvers<undefined>();
    window.history.replaceState(null, "", "/acme/free-content?post=post-1");
    const api = mountContentPage(FreeContentPage, {
      ...answers,
      "POST schedule": async (...input) => {
        await answered.promise;
        return answers["POST schedule"]?.(...input);
      },
    });
    await wait(time.ONE_SECOND);

    click(buttonNamed("Schedule"));
    await wait(time.ONE_SECOND);
    expect(openDialog()).toBeNull();
    expect(drafts()).toEqual([]);
    expect(tileLabels()).toEqual([
      expect.stringMatching(/^Scheduled, Tomorrow, 10:00 am, LinkedIn and X: Fourteen days/),
    ]);
    expect(document.activeElement).toBe(tiles()[0]);
    expect(shownToasts()).toEqual([]);

    answered.resolve(undefined);
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toEqual(["Scheduled for tomorrow, 10:00 am"]);
    expect(changes(api)).toEqual([{ body: { scheduledAt: TOMORROW }, name: "POST schedule" }]);

    click(buttonNamed("Undo"));
    await wait(0);
    expect(tiles()).toEqual([]);
    expect(drafts()).toHaveLength(1);
    await wait(time.ONE_SECOND);
    expect(content.posts[0]?.status).toBe("draft");
  });

  it("saves the last edit first, and stays a draft while that fails", async () => {
    const [content] = written();
    const api = await openContent(content, "?post=post-1");
    edit("Last words.");
    content.refusals.push(
      refusal("Down", httpStatus.BAD_GATEWAY),
      refusal("Down", httpStatus.BAD_GATEWAY),
    );
    click(buttonNamed("Schedule"));
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toEqual([
      "Your last change isn't saved yet, so the post wasn't scheduled. Try again.",
    ]);
    expect(postText()).toBe("Last words.");

    click(buttonNamed("Schedule"));
    await wait(time.ONE_SECOND);
    expect(changes(api).slice(-2)).toEqual([
      { body: { text: "Last words." }, name: "PATCH linkedin" },
      { body: { scheduledAt: TOMORROW }, name: "POST schedule" },
    ]);
  });

  it("goes from News to its day on the calendar", async () => {
    const [content] = written();
    await openNews(content, "?post=post-1");

    click(buttonNamed("Schedule"));
    await wait(time.ONE_SECOND);
    expect(window.location.href).toMatch(/\/acme\/free-content$/);
    expect(shownToasts()).toEqual(["Scheduled for tomorrow, 10:00 am"]);
    unmountAll();
    await openContent(content);
    expect(document.activeElement).toBe(tiles()[0]);
  });

  it("takes a time picked before, without telling the server until then", async () => {
    const [content] = written();
    const api = await openContent(content, "?post=post-1");
    await openPicker("Tomorrow, 10:00 am");
    expect(document.activeElement).toBe(buttonNamed("Thursday, December 31"));

    pickDay("Next month");
    pickDay("Wednesday, January 6");
    await pickTime("2:30 pm");
    expect(changes(api)).toEqual([]);
    expect(dialogText()).toContain("Wed, Jan 6, 2027, 2:30 pm");

    click(buttonNamed("Schedule"));
    await wait(time.ONE_SECOND);
    const at = new Date(2027, 0, 6, 14, 30).toISOString();
    expect(changes(api)).toEqual([{ body: { scheduledAt: at }, name: "POST schedule" }]);
    expect(document.querySelector('h2[aria-live="polite"]')?.textContent).toBe("January 2027");
    expect(document.activeElement).toBe(tiles()[0]);
  });

  it("suggests the next free day once another post took this one", async () => {
    const [content] = written();
    content.schedule(content.add(DESK_STORY, { x: X_POST }), TOMORROW);
    await openContent(content, "?post=post-1");
    expect(buttonNamed("Fri, Jan 1, 2027, 10:00 am")).toBeDefined();
  });

  it.each([
    [errors.CONTENT_OFF, "Social posts are off, so the post wasn't scheduled."],
    [errors.INVALID_DATA, "That time has passed. Pick another one."],
  ])("refused with %s takes the tile away again and says why", async (code, line) => {
    const [content] = written();
    await openContent(content, "?post=post-1");
    content.refusals.push(refusal(code, httpStatus.CONFLICT));

    click(buttonNamed("Schedule"));
    await wait(time.ONE_SECOND);
    expect(tiles()).toEqual([]);
    expect(drafts()).toHaveLength(1);
    expect(shownToasts()).toEqual([line]);
    click(buttonNamed("Open"));
    await wait(0);
    expect(postText()).toBe(LINKEDIN_POST);
  });

  it("counts when only the answer got lost", async () => {
    const [content, post] = written();
    window.history.replaceState(null, "", "/acme/free-content?post=post-1");
    mountContentPage(FreeContentPage, {
      ...content.answers,
      "POST schedule": async () => {
        content.schedule(post, TOMORROW);
        throw new TypeError("Failed to fetch");
      },
    });
    await wait(time.ONE_SECOND);

    click(buttonNamed("Schedule"));
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toEqual(["Scheduled for tomorrow, 10:00 am"]);
    expect(tiles()).toHaveLength(1);
  });
});

describe("a scheduled post", () => {
  it("takes another time and an edit without scheduling it again", async () => {
    const [content, post] = scheduled();
    const api = await openContent(content, "?post=post-1");
    expect(dialogText()).toContain("Scheduled");

    await openPicker("Tomorrow, 10:00 am");
    pickDay("Next month");
    pickDay("Wednesday, January 6");
    press("Escape");
    await wait(0);
    expect(tileLabels()).toEqual([
      expect.stringMatching(/^Scheduled, Wed, Jan 6, 2027, 10:00 am, /),
    ]);
    await wait(time.ONE_SECOND);
    edit("Another opening.");
    await wait(AUTOSAVE_MS);

    expect(openDialog()).not.toBeNull();
    expect(shownToasts()).toEqual([]);
    expect(changes(api)).toEqual([
      { body: { scheduledAt: NEXT_WEEK }, name: "POST schedule" },
      { body: { text: "Another opening." }, name: "PATCH linkedin" },
    ]);
    expect(post).toMatchObject({ scheduledAt: NEXT_WEEK, status: "scheduled" });
  });

  it.each([
    ["Escape", async () => press("Escape")],
    [
      "a click beside it",
      async () => clickWithMouse(openDialog()?.querySelector("h2") ?? document.body),
    ],
    [
      "the button with the date",
      async () => clickWithMouse(buttonNamed("Wed, Jan 6, 2027, 2:30 pm")),
    ],
    ["the previous post", async () => clickWithMouse(buttonNamed("Previous post"))],
    ["the next post", async () => clickWithMouse(buttonNamed("Next post"))],
    ["closing the post", async () => clickWithMouse(buttonNamed("Close"))],
    ["Back in the browser", () => act(async () => window.history.back())],
    [
      "the menu, without a pick",
      async () => {
        await clickWithMouse(buttonNamed("More options"));
        await wait(time.ONE_SECOND);
        press("Escape");
      },
    ],
  ])("moves once, to the last time picked, when the picker is closed by %s", async (_, close) => {
    const [content, post] = scheduled();
    content.schedule(
      content.add(DESK_STORY, { x: X_POST }),
      new Date(2026, 11, 31, 8).toISOString(),
    );
    content.schedule(content.add(DESK_STORY, { x: X_POST }), new Date(2027, 0, 2, 8).toISOString());
    const api = await openContent(content);
    click(tiles()[1] ?? document.body);
    await wait(time.ONE_SECOND);

    await openPicker("Tomorrow, 10:00 am");
    pickDay("Next month");
    pickDay("Tuesday, January 5");
    pickDay("Wednesday, January 6");
    await pickTime("2:30 pm");
    await wait(time.ONE_MINUTE);
    expect(dialogText()).toContain("Wed, Jan 6, 2027, 2:30 pm");
    expect(tileLabels()[1]).toMatch(/^Scheduled, Tomorrow, 10:00 am, /);
    expect(changes(api)).toEqual([]);

    await close();
    await wait(time.ONE_SECOND);
    const scheduledAt = new Date(2027, 0, 6, 14, 30).toISOString();
    expect(changes(api)).toEqual([{ body: { scheduledAt }, name: "POST schedule" }]);
    expect(post.scheduledAt).toBe(scheduledAt);
  });

  it("isn't touched when the picker closes on the time it had", async () => {
    const [content] = scheduled();
    const api = await openContent(content, "?post=post-1");
    await openPicker("Tomorrow, 10:00 am");
    press("Escape");
    await wait(time.ONE_SECOND);

    await openPicker("Tomorrow, 10:00 am");
    pickDay("Wednesday, December 30");
    expect(dialogText()).toContain("Today, 10:00 am");
    pickDay("Thursday, December 31");
    press("Escape");
    await wait(time.ONE_SECOND);
    expect(changes(api)).toEqual([]);
  });

  it.each([
    ["Unschedule", "POST unschedule", async () => clickWithMouse(buttonNamed("Unschedule"))],
    [
      "Post",
      "POST publish",
      async () => {
        await pickWithMouse("Post now");
        await clickWithMouse(buttonNamed("Post"));
      },
    ],
    ["Discard", "DELETE post-1", async () => pickWithMouse("Discard")],
  ])("forgets a picked time when %s is pressed over the open picker", async (_, name, change) => {
    const [content, post] = scheduled();
    const api = await openContent(content, "?post=post-1");
    await openPicker("Tomorrow, 10:00 am");
    pickDay("Next month");
    pickDay("Wednesday, January 6");

    await change();
    await wait(time.ONE_SECOND);
    expect(changes(api)).toEqual([{ body: null, name }]);
    expect(post.scheduledAt).not.toBe(NEXT_WEEK);
  });

  it("takes a picked time after all when it is kept instead of posted", async () => {
    const [content] = scheduled();
    const api = await openContent(content, "?post=post-1");
    await openPicker("Tomorrow, 10:00 am");
    pickDay("Next month");
    pickDay("Wednesday, January 6");
    await pickWithMouse("Post now");
    expect(changes(api)).toEqual([]);

    await pickOption("Keep scheduled");
    expect(changes(api)).toEqual([{ body: { scheduledAt: NEXT_WEEK }, name: "POST schedule" }]);
    expect(buttonNamed("Wed, Jan 6, 2027, 10:00 am")).toBeDefined();
  });

  it("stays where it was when the picked time passes before the picker closes", async () => {
    const [content, post] = scheduled();
    await openContent(content, "?post=post-1");
    await openPicker("Tomorrow, 10:00 am");
    pickDay("Wednesday, December 30");
    await wait(time.ONE_HOUR + time.ONE_MINUTE);
    expect(dialogText()).toContain("Today, 10:00 am");

    press("Escape");
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toEqual(["That time has passed, so the post wasn't moved."]);
    expect(buttonNamed("Tomorrow, 10:00 am")).toBeDefined();
    expect(post).toMatchObject({ scheduledAt: TOMORROW, status: "scheduled" });
  });

  it("goes back to its old time when the new one is refused", async () => {
    const [content] = scheduled();
    await openContent(content, "?post=post-1");
    content.refusals.push(refusal("Down", httpStatus.BAD_GATEWAY));

    await openPicker("Tomorrow, 10:00 am");
    pickDay("Next month");
    pickDay("Wednesday, January 6");
    press("Escape");
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toEqual(["The time wasn't changed. Try again."]);
    expect(buttonNamed("Tomorrow, 10:00 am")).toBeDefined();
  });

  it("becomes a draft again with Unschedule, in the open dialog", async () => {
    const [content] = scheduled();
    const api = await openContent(content, "?post=post-1");

    click(buttonNamed("Unschedule"));
    await wait(0);
    expect(buttonNamed("Schedule")).toBeDefined();
    expect(document.activeElement).toBe(buttonNamed("Schedule"));
    click(buttonNamed("Schedule"));
    await wait(time.ONE_SECOND);
    expect(openDialog()).not.toBeNull();
    expect(shownToasts()).toEqual(["Moved to drafts"]);
    expect(tiles()).toEqual([]);
    expect(changes(api)).toEqual([{ body: null, name: "POST unschedule" }]);
    expect(buttonNamed("Tomorrow, 10:00 am")).toBeDefined();
  });

  it("can go out right away instead, or be kept", async () => {
    const [content] = scheduled();
    const api = await openContent(content, "?post=post-1");
    await pickOption("Post now");
    expect(document.activeElement).toBe(buttonNamed("Post"));
    await pickOption("Keep scheduled");
    expect(document.activeElement).toBe(buttonNamed("Unschedule"));
    expect(changes(api)).toEqual([]);

    await pickOption("Post now");
    click(buttonNamed("Post"));
    await wait(0);
    expect(tileLabels()).toEqual([expect.stringMatching(/^Posting, Today, /)]);
    expect(changes(api)).toEqual([{ body: null, name: "POST publish" }]);
  });

  it.each([
    ["Unschedule", async () => click(buttonNamed("Unschedule"))],
    [
      "a new time",
      async () => {
        await openPicker("Tomorrow, 10:00 am");
        pickDay("Next month");
        pickDay("Wednesday, January 6");
        press("Escape");
      },
    ],
    ["Discard", async () => pickOption("Discard")],
  ])("is already going out when %s comes too late", async (_case, change) => {
    const [content, post] = scheduled();
    await openContent(content, "?post=post-1");
    content.publish(post);
    content.refusals.push(refusal(errors.CONTENT_ALREADY_OUT, httpStatus.CONFLICT));

    await change();
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toEqual(["This post is already going out"]);
    expect(tileLabels()).toEqual([expect.stringMatching(/^Posting, Today, /)]);
  });

  it("shows only the networks it was scheduled for", async () => {
    const [content] = written();
    content.accounts = [contentAccount("linkedin")];
    content.schedule(content.posts[0] ?? content.add(CLINIC_STORY), TOMORROW);
    content.accounts = new FakeContent().accounts;
    await openContent(content);
    expect(tileLabels()).toEqual([expect.stringMatching(/10:00 am, LinkedIn: /)]);
  });

  it("follows by itself when its time comes", async () => {
    const [content, post] = scheduled(new Date(2026, 11, 30, 9, 10).toISOString());
    await openContent(content);
    expect(tileLabels()).toEqual([expect.stringMatching(/^Scheduled, Today, 9:10 am/)]);

    await wait(10 * time.ONE_MINUTE);
    content.publish(post);
    await wait(time.ONE_MINUTE);
    content.settle("linkedin", { state: "posted" }, post);
    content.settle("x", { state: "posted" }, post);
    await wait(NEXT_POLL_MS);
    expect(tileLabels()).toEqual([expect.stringMatching(/^Posted, Today, /)]);
    expect(shownToasts()).toEqual(["Posted to LinkedIn and X"]);
  });

  it("is among the drafts once it missed its time", async () => {
    const [content, post] = written();
    post.isMissed = true;
    await openContent(content);
    expect(drafts()).toEqual([`${LINKEDIN_POST}LinkedInXMissed its time`]);
  });
});

describe("the picker", () => {
  it("offers no day or time that has passed or is over a year ahead", async () => {
    const [content] = written();
    vi.setSystemTime(new Date(2026, 11, 30, 21, 10));
    await openContent(content, "?post=post-1");
    await openPicker("Tomorrow, 10:00 am");

    expect(buttonNamed("Tuesday, December 29").disabled).toBe(true);
    expect(buttonNamed("Previous month", picker()).getAttribute("aria-disabled")).toBe("true");
    pickDay("Previous month");
    expect(picker().textContent).toContain("December 2026");

    pickDay("Wednesday, December 30");
    await wait(0);
    expect(dialogText()).toContain("Today, 9:30 pm");
    click(picker().querySelector<HTMLElement>('[role="combobox"]') ?? picker());
    await wait(time.ONE_SECOND);
    expect(
      [...document.querySelectorAll('[role="option"]:not([aria-disabled="true"])')].map(
        ({ textContent }) => textContent,
      ),
    ).toEqual(["9:30 pm", "10:00 pm"]);
    press("Escape");
    await wait(time.ONE_SECOND);

    for (let month = 0; month < 14; month += 1) {
      pickDay("Next month");
    }

    expect(picker().textContent).toContain("December 2027");
    expect(buttonNamed("Thursday, December 30").disabled).toBe(false);
    expect(buttonNamed("Friday, December 31").disabled).toBe(true);
  });

  it("marks the days that have another post", async () => {
    const [content] = written();
    content.schedule(content.add(DESK_STORY, { x: X_POST }), NEXT_WEEK);
    await openContent(content, "?post=post-1");
    await openPicker("Tomorrow, 10:00 am");
    pickDay("Next month");

    const marked = [...picker().querySelectorAll('[role="group"] button')].filter(
      (day) => day.childElementCount > 0,
    );
    expect(marked.map((day) => day.getAttribute("aria-label"))).toEqual([
      "Wednesday, January 6, has a post",
    ]);
  });

  it("is walked through with the arrows, and Escape closes only the picker", async () => {
    const [content] = scheduled(new Date(2027, 0, 13, 10).toISOString());
    await openContent(content, "?post=post-1");
    await openPicker("Wed, Jan 13, 2027, 10:00 am");
    const moves = [
      ["ArrowRight", "Thursday, January 14"],
      ["ArrowDown", "Thursday, January 21"],
      ["ArrowLeft", "Wednesday, January 20"],
      ["ArrowUp", "Wednesday, January 13"],
    ] as const;

    for (const [key, day] of moves) {
      press(key);
      expect(document.activeElement).toBe(buttonNamed(day));
    }

    press("Escape");
    await wait(time.ONE_SECOND);
    expect(document.querySelector('[aria-label="Pick a day and time"]')).toBeNull();
    expect(openDialog()).not.toBeNull();
    expect(document.activeElement).toBe(buttonNamed("Wed, Jan 13, 2027, 10:00 am"));
  });

  it("is closed by a click beside the post, and the post by the next one", async () => {
    const [content] = scheduled();
    await openContent(content, "?post=post-1");
    await openPicker("Tomorrow, 10:00 am");
    const beside = openDialog()?.parentElement ?? document.body;

    for (const isPostOpen of [true, false]) {
      act(() => beside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
      click(beside);
      await wait(time.ONE_SECOND);
      expect(document.querySelector('[aria-label="Pick a day and time"]')).toBeNull();
      expect(openDialog() !== null).toBe(isPostOpen);
    }
  });
});

describe("the switch", () => {
  it("turns everything off that would make or send a post, and on again", async () => {
    const [content] = scheduled();
    content.add(DESK_STORY, { linkedin: LINKEDIN_POST });
    const api = await openContent(content);
    expect(document.body.textContent).not.toContain(OFF);

    click(freeContentSwitch());
    await wait(0);
    expect(note()).toBe(OFF);
    expect(buttonNamed("New post").disabled).toBe(true);
    expect(tiles()[0]?.className).toContain("opacity-45");
    await wait(time.ONE_SECOND);
    expect(content.isOn).toBe(false);

    click(tiles()[0] ?? document.body);
    await wait(time.ONE_SECOND);
    expect(buttonNamed("Tomorrow, 10:00 am").disabled).toBe(true);
    expect(buttonNamed("Generate another").disabled).toBe(true);
    expect(postText()).toBe(LINKEDIN_POST);
    click(buttonNamed("Unschedule"));
    await wait(time.ONE_SECOND);
    expect(buttonNamed("Schedule").disabled).toBe(true);
    await closePost();

    click(freeContentSwitch());
    await wait(time.ONE_SECOND);
    expect(note()).toBeNull();
    expect(changes(api)).toEqual([
      { body: { isOn: false }, name: "PATCH content" },
      { body: null, name: "POST unschedule" },
      { body: { isOn: true }, name: "PATCH content" },
    ]);
  });

  it("goes back when the server doesn't take it", async () => {
    const [content] = scheduled();
    await openContent(content);
    content.refusals.push(refusal("Down", httpStatus.BAD_GATEWAY));

    click(freeContentSwitch());
    await wait(time.ONE_SECOND);
    expect(shownToasts()).toEqual(["Social posts weren't turned off. Try again."]);
    expect(freeContentSwitch().getAttribute("aria-checked")).toBe("true");
    expect(note()).toBeNull();
  });

  it("is on News as a note, over stories nothing can be made from", async () => {
    const [content] = written();
    content.isOn = false;
    await openNews(content);
    expect(document.body.textContent).toContain(OFF);
    expect(buttonNamed("Generate another").disabled).toBe(true);
    expect(buttonNamed("Generate post").disabled).toBe(true);

    click(buttonNamed("Turn on"));
    await wait(time.ONE_SECOND);
    expect(document.body.textContent).not.toContain(OFF);
    expect(buttonNamed("Generate post").disabled).toBe(false);
  });

  it("can be turned on from the note while there is nothing else on the page", async () => {
    const content = new FakeContent([]);
    content.isOn = false;
    await openContent(content);
    click(buttonNamed("Turn on"));
    await wait(time.ONE_SECOND);
    expect(content.isOn).toBe(true);
    expect(document.body.textContent).not.toContain(OFF);
  });
});

describe("the accounts", () => {
  it("say when none is left, and scheduled posts wait", async () => {
    const [content] = scheduled();
    content.accounts = [];
    await openContent(content);
    expect(note()).toBe(
      "No account is connected. Scheduled posts wait until you connect one.Connect an account",
    );
    expect(tiles()[0]?.className).toContain("opacity-45");

    click(buttonNamed("Connect an account"));
    await wait(0);
    expect(openDialog()?.textContent).toContain("Accounts");
  });

  it("say when one is signed out, and go to its login page", async () => {
    const assign = vi.spyOn(window.location, "assign").mockReturnValue();
    const [content] = scheduled();
    content.accounts = [contentAccount("linkedin", { status: "signed_out" }), contentAccount("x")];
    const api = await openContent(content);
    expect(note()).toBe(
      "LinkedIn needs you to sign in again. Posts can't go there until you do.Reconnect",
    );

    click(buttonNamed("Reconnect"));
    await wait(0);
    expect(changes(api)).toEqual([{ body: { network: "linkedin" }, name: "POST accounts" }]);
    expect(assign).toHaveBeenCalledOnce();
  });

  it("say it too when an account signs out while the page is open", async () => {
    const [content, post] = scheduled();
    await openContent(content, "?post=post-1");
    expect(note()).toBeNull();

    await pressPost();
    await wait(time.ONE_SECOND);
    content.accounts = [contentAccount("linkedin", { status: "signed_out" }), contentAccount("x")];
    content.settle("linkedin", { failure: "signed_out", state: "not_sent" }, post);
    content.settle("x", { state: "posted" }, post);
    await wait(time.ONE_MINUTE);
    expect(note()).toContain("LinkedIn needs you to sign in again.");
  });
});
