// @vitest-environment happy-dom
import { httpStatus, queryKeys, time } from "@huglead/shared/constants";
import type { MessageStyleDto, OrganizationDto } from "@huglead/shared/dtos";
import { delay } from "@huglead/shared/utils";
import { SaveMessageStyleBodySchema } from "@huglead/shared/validators";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageStyleForm } from "../../src/components/organizations/messages/MessageStyleForm";
import { useMessageStyle } from "../../src/hooks/useMessageStyle";
import { hasUnsavedChanges, unsavedChangesStore } from "../../src/lib/unsaved-changes";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";
import {
  buttonNamed,
  chooseRadio,
  click,
  clickWithMouse,
  labelledInput,
  leaveField,
  leaveWindow,
  mount,
  press,
  radioNamed,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import { ORGANIZATION_ID } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const ORGANIZATION: OrganizationDto = {
  accessState: "normal",
  createdAt: "2026-01-01T00:00:00.000Z",
  id: ORGANIZATION_ID,
  logoUrl: null,
  name: "Acme",
  onboardingRequired: false,
  slug: "acme",
  viewerRole: "owner",
};

const AI_STYLE: MessageStyleDto = {
  checkedLeads: 144,
  knownFor: { company: 84, first_name: 144, job_title: 0, last_name: 144, sender_name: 144 },
  mode: "ai",
  senderName: "Ada Lovelace",
  subject: null,
  text: null,
  unsentLeads: 144,
};
const TEMPLATE = { mode: "template", subject: "A question", text: "Hi {first_name}" } as const;
const TEMPLATE_STYLE: MessageStyleDto = { ...AI_STYLE, ...TEMPLATE };

const LONG = time.ONE_HOUR;
const HALF_TYPED = "Hi {first_name";
const HALF_WRITTEN = "Hi, how is";
const AI = "AI-powered icebreaker";
const OWN = "My own template";
const WAITING = "AI messages stay on until your template is ready.";

function Page() {
  const { data } = useMessageStyle(ORGANIZATION_ID);

  return data === undefined
    ? null
    : createElement(MessageStyleForm, {
        canManage: true,
        isLapsed: true,
        organizationId: ORGANIZATION_ID,
        style: data,
      });
}

function openMessages(style: MessageStyleDto) {
  const saves: unknown[] = [];
  const api = {
    answersAfterMs: 0,
    fails: false,
    isDown: false,
    isOffline: false,
    losesAnswers: false,
    stored: style,
  };
  const answer: typeof fetch = async (_input, init) => {
    if (api.isOffline) {
      throw new TypeError("Failed to fetch");
    }

    if (api.isDown) {
      return new Response("Bad gateway", { status: httpStatus.BAD_GATEWAY });
    }

    if (init?.method === "PUT") {
      const body = SaveMessageStyleBodySchema.parse(JSON.parse(String(init.body)));
      saves.push(body);

      if (api.fails) {
        return Response.json(null, { status: httpStatus.INTERNAL_SERVER_ERROR });
      }

      api.stored = { ...api.stored, ...body };

      if (api.answersAfterMs > 0) {
        await delay(api.answersAfterMs);
      }

      if (api.losesAnswers) {
        return Response.json(null, { status: httpStatus.INTERNAL_SERVER_ERROR });
      }
    }

    return Response.json({ data: api.stored, success: true });
  };
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { networkMode: "always" } },
  });
  queryClient.setQueryData(queryKeys.messageStyle(ORGANIZATION_ID), style);
  mount(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(ApiClientProvider, {
        children: createElement(ActiveOrganizationProvider, {
          children: createElement(Page),
          organization: ORGANIZATION,
        }),
        fetch: answer,
      }),
    ),
  );

  return { api, queryClient, saves };
}

function subject(): HTMLInputElement {
  return labelledInput("Email subject");
}

function template(): HTMLTextAreaElement {
  const found = document.querySelector("textarea");

  if (found === null) {
    throw new Error("No template");
  }

  return found;
}

function variableNamed(name: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find(({ textContent }) =>
    textContent.startsWith(name),
  );

  if (found === undefined) {
    throw new Error(`No variable "${name}"`);
  }

  return found;
}

async function insertVariable(name: string): Promise<void> {
  await clickWithMouse(buttonNamed("Insert variable"));
  await clickWithMouse(variableNamed(name));
}

function labelOf(field: HTMLTextAreaElement): HTMLLabelElement {
  const [label] = field.labels;

  if (label === undefined) {
    throw new Error("No label");
  }

  return label;
}

function helpIcon(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[aria-label="About Your template"]');

  if (found === null) {
    throw new Error("No help");
  }

  return found;
}

function helpText(): HTMLElement | null {
  return document.querySelector('[role="dialog"]');
}

async function openHelp(): Promise<void> {
  act(() => helpIcon().focus());
  act(() => helpIcon().click());
  await wait(time.ONE_SECOND);
  expect(helpText()?.contains(document.activeElement), "the help takes the focus").toBe(true);
}

async function loseFocusWithHelp(): Promise<void> {
  act(() => {
    helpIcon().dispatchEvent(
      new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
    );
    helpIcon().dispatchEvent(new MouseEvent("mouseenter"));
    helpIcon().dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
  });
  await wait(time.ONE_SECOND);
  const text = helpText();
  act(() => text?.focus());
  expect(document.activeElement).toBe(text);

  act(() => helpIcon().dispatchEvent(new MouseEvent("mouseleave")));
  await wait(time.ONE_SECOND);
  expect(helpText()).toBeNull();
  expect(document.activeElement).toBe(document.body);
}

async function openVariables(): Promise<void> {
  await clickWithMouse(buttonNamed("Insert variable"));
  expect(variableNamed("First name")).toBeInstanceOf(HTMLButtonElement);
}

async function leaveEditor(): Promise<void> {
  act(() => template().blur());
  await wait(0);
}

async function hideTab(): Promise<void> {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  await wait(0);
}

async function comeBack(): Promise<void> {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  act(() => window.dispatchEvent(new Event("visibilitychange")));
  await wait(time.ONE_SECOND);
}

function pageText(): string {
  return document.body.textContent;
}

function isUnsaved(): boolean {
  return hasUnsavedChanges(unsavedChangesStore.getState());
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  unmountAll();
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("a template that is being written", () => {
  it("is never sent while typing, however long that takes, but once on leaving", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);

    for (const text of ["Hey", "Hey {first_name}", "Hey {first_name}, a word"]) {
      typeInto(template(), text);
      await wait(LONG);
    }

    expect(saves).toEqual([]);
    await leaveEditor();
    expect(pageText()).toContain("Saved");
    expect(isUnsaved()).toBe(false);
    await wait(LONG);

    expect(saves).toEqual([{ mode: "template", text: "Hey {first_name}, a word" }]);
  });

  it.each([
    ["Enter in the subject", () => press("Enter")],
    ["going to another window", leaveWindow],
    ["hiding the tab", hideTab],
    ["leaving the page", () => act(unmountAll)],
  ])("sends the subject together with the template on %s", async (_way, leave) => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(subject(), "Another question");

    await leave();
    await wait(0);

    expect(saves).toEqual([{ mode: "template", subject: "Another question" }]);
  });

  it.each([
    ["leaving the editor", leaveEditor],
    ["going to another window", leaveWindow],
    ["hiding the tab", hideTab],
    ["leaving the page", () => act(unmountAll)],
  ])("is never stored with a half-typed variable, also not on %s", async (_way, leave) => {
    const { api, saves } = openMessages(TEMPLATE_STYLE);
    typeInto(subject(), "Another question");
    typeInto(template(), HALF_TYPED);
    await wait(LONG);
    expect(isUnsaved(), "it asks before leaving").toBe(true);
    saves.splice(0);

    await leave();
    await wait(LONG);

    expect(saves).toEqual([]);
    expect(api.stored.text).toBe(TEMPLATE.text);
  });

  it("shows its error at once, and saves nothing of the pair while one is wrong", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(template(), HALF_TYPED);
    await wait(time.ONE_SECOND);
    expect(template().getAttribute("aria-invalid")).toBe("true");

    typeInto(subject(), "Another question");
    await leaveEditor();
    expect(saves).toEqual([]);

    typeInto(template(), "Hi {first_name}!");
    await leaveEditor();
    expect(saves).toEqual([
      { mode: "template", subject: "Another question", text: "Hi {first_name}!" },
    ]);
  });

  it("is not left by choosing a variable, which goes in at the caret", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(template(), "Hi , how are you?");
    act(() => template().setSelectionRange(3, 3));

    await insertVariable("First name");
    await wait(LONG);

    expect(template().value).toBe("Hi {first_name}, how are you?");
    expect(document.activeElement).toBe(template());
    expect(saves).toEqual([]);

    await leaveEditor();
    expect(saves).toEqual([{ mode: "template", text: "Hi {first_name}, how are you?" }]);
  });

  it("is not left by reading the help next to it, also not with the Tab key", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(template(), HALF_WRITTEN);
    await openHelp();
    expect(saves).toEqual([]);

    const markers = [...document.querySelectorAll<HTMLElement>("[data-base-ui-focus-guard]")];
    expect(markers).not.toEqual([]);

    for (const marker of markers) {
      act(() => marker.focus());
      await wait(time.ONE_SECOND);
      expect(saves).toEqual([]);
      act(() => template().focus());
    }

    await leaveEditor();
    expect(saves).toEqual([{ mode: "template", text: HALF_WRITTEN }]);
  });

  it("is not left by a click on its own label, however long the button is held", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(template(), HALF_WRITTEN);

    await clickWithMouse(labelOf(template()), LONG);
    await wait(LONG);

    expect(document.activeElement).toBe(template());
    expect(saves).toEqual([]);
  });

  it("is not left for the subject, which is saved together with it", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(template(), HALF_WRITTEN);
    await clickWithMouse(subject());
    typeInto(subject(), "Another question");
    await clickWithMouse(template());
    await wait(LONG);
    expect(saves).toEqual([]);

    await leaveEditor();
    expect(saves).toEqual([{ mode: "template", subject: "Another question", text: HALF_WRITTEN }]);
  });

  it("is still being written after a look at the variables with the keyboard", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(template(), HALF_WRITTEN);
    const button = buttonNamed("Insert variable");
    act(() => button.focus());
    act(() => button.click());
    await wait(time.ONE_SECOND);
    act(() => variableNamed("First name").focus());

    press("Escape");
    await wait(time.ONE_SECOND);
    expect(document.activeElement).toBe(button);
    expect(saves).toEqual([]);

    act(() => button.blur());
    await wait(0);
    expect(saves).toEqual([{ mode: "template", text: HALF_WRITTEN }]);
  });

  it.each([
    ["the help", openHelp],
    ["the variables", openVariables],
  ])("is not left by the click beside it that closes %s, but by the next", async (_what, open) => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(template(), HALF_WRITTEN);
    await open();

    await clickWithMouse(document.body);
    await wait(LONG);
    expect(helpText()).toBeNull();
    expect(buttonNamed("Insert variable").getAttribute("aria-expanded")).toBe("false");
    expect(saves).toEqual([]);

    await clickWithMouse(document.body);
    expect(saves).toEqual([{ mode: "template", text: HALF_WRITTEN }]);
    await clickWithMouse(document.body);
    await wait(LONG);
    expect(saves).toHaveLength(1);
  });

  it.each([
    ["the help", openHelp],
    ["the variables", openVariables],
  ])("is left once for another control while %s is open", async (_what, open) => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    const other = document.createElement("button");
    document.body.append(other);
    typeInto(template(), HALF_WRITTEN);
    await open();

    await clickWithMouse(other);
    await wait(LONG);

    expect(document.activeElement).toBe(other);
    expect(saves).toEqual([{ mode: "template", text: HALF_WRITTEN }]);
  });

  it("is not left by a second click while the help fades out, which gives the focus back", async () => {
    const { promise, resolve } = Promise.withResolvers<undefined>();
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(template(), HALF_WRITTEN);
    await openHelp();
    Object.assign(helpText() ?? {}, { getAnimations: () => [{ finished: promise }] });

    await clickWithMouse(document.body);
    await clickWithMouse(document.body);
    expect(document.activeElement).toBe(document.body);
    resolve(undefined);
    await wait(LONG);

    expect(helpText()).toBeNull();
    expect(document.activeElement).toBe(helpIcon());
    expect(saves).toEqual([]);
    await clickWithMouse(document.body);
    expect(saves).toEqual([{ mode: "template", text: HALF_WRITTEN }]);
  });

  it("is still being written when the help goes away together with the focus", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(template(), HALF_WRITTEN);
    await loseFocusWithHelp();

    await clickWithMouse(labelOf(template()));
    await loseFocusWithHelp();
    await insertVariable("First name");
    await wait(LONG);

    expect(template().value).toContain("{first_name}");
    expect(saves).toEqual([]);
  });

  it.each([
    ["a click beside it", () => clickWithMouse(document.body)],
    ["the Tab key", () => act(() => document.querySelector<HTMLElement>("#next")?.focus())],
    ["going to another window", async () => act(() => window.dispatchEvent(new Event("blur")))],
  ])("is left once by %s after the help took the focus away", async (_way, leave) => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    const next = document.createElement("button");
    next.id = "next";
    document.body.append(next);
    typeInto(template(), HALF_WRITTEN);
    await loseFocusWithHelp();
    await wait(LONG);
    expect(saves).toEqual([]);

    await leave();
    await wait(0);
    expect(pageText()).toContain("Saved");
    await clickWithMouse(document.body);
    await wait(LONG);

    expect(saves).toEqual([{ mode: "template", text: HALF_WRITTEN }]);
  });

  it("can't be emptied, and says so on leaving", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(subject(), "");
    typeInto(template(), "");
    await leaveEditor();
    await wait(LONG);

    expect(template().getAttribute("aria-invalid")).toBe("true");
    expect(saves).toEqual([]);
    expect(isUnsaved()).toBe(true);
  });

  it("stays after a failed save with the reason, and is saved with Try again", async () => {
    const { api } = openMessages(TEMPLATE_STYLE);
    api.fails = true;
    typeInto(template(), "Hey");
    await leaveEditor();
    expect(template().value).toBe("Hey");
    expect(pageText()).toContain("Couldn't save your changes");
    expect(isUnsaved()).toBe(true);

    api.fails = false;
    click(buttonNamed("Try again"));
    await wait(0);

    expect(api.stored.text).toBe("Hey");
    expect(isUnsaved()).toBe(false);
  });

  it("fails again with Try again while offline, and later reads what is stored first", async () => {
    const { api, queryClient } = openMessages(TEMPLATE_STYLE);
    const queryKey = queryKeys.messageStyle(ORGANIZATION_ID);
    api.losesAnswers = true;
    typeInto(template(), "Hey");
    await leaveEditor();
    expect(api.stored.text, "only the answer was lost").toBe("Hey");

    api.isOffline = true;
    onlineManager.setOnline(false);
    await comeBack();
    expect(queryClient.getQueryState(queryKey)?.fetchStatus).toBe("paused");
    click(buttonNamed("Try again"));
    await wait(0);
    expect(pageText()).toContain("Couldn't save this.");
    expect(pageText()).not.toContain("Saving");
    expect(template().value).toBe("Hey");
    expect(isUnsaved()).toBe(true);

    api.isOffline = false;
    api.losesAnswers = false;
    await comeBack();
    expect(queryClient.getQueryState(queryKey)?.fetchStatus).toBe("paused");
    typeInto(template(), TEMPLATE.text);
    await leaveEditor();
    expect(api.stored.text).toBe(TEMPLATE.text);
    expect(isUnsaved()).toBe(false);
  });

  it("says that it isn't saved, also when only the read before the next save fails", async () => {
    const { api, saves } = openMessages(TEMPLATE_STYLE);
    api.isDown = true;
    typeInto(template(), "Hey");
    await leaveEditor();
    click(buttonNamed("Try again"));
    await wait(0);

    expect(saves).toEqual([]);
    expect(pageText()).toContain("Couldn't save your changes. Please try again.");
    expect(template().value).toBe("Hey");

    api.isDown = false;
    click(buttonNamed("Try again"));
    await wait(0);
    expect(saves).toEqual([{ mode: "template", text: "Hey" }]);
  });

  it("tells the user on the next page when the last save failed", async () => {
    const { api } = openMessages(TEMPLATE_STYLE);
    api.fails = true;
    typeInto(template(), "Hey");

    act(unmountAll);
    await wait(0);

    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "Your last change on Messages wasn't saved.",
      expect.anything(),
    );
  });
});

describe("the choice between AI and an own template", () => {
  it("keeps AI messages until a first template is ready, and then saves both", async () => {
    const { api, saves } = openMessages(AI_STYLE);
    chooseRadio(OWN);
    await wait(LONG);
    expect(pageText()).toContain(WAITING);
    expect(saves).toEqual([]);
    expect(isUnsaved(), "nothing was typed").toBe(false);

    typeInto(template(), HALF_TYPED);
    await leaveEditor();
    expect(api.stored.mode).toBe("ai");
    expect(isUnsaved()).toBe(true);

    typeInto(template(), "Hi {first_name}");
    await leaveEditor();
    expect(saves).toEqual([{ mode: "template", text: "Hi {first_name}" }]);
    await wait(time.ONE_SECOND);
    expect(pageText()).not.toContain(WAITING);
  });

  it("asks nothing for a template that was typed and emptied again", async () => {
    const { saves } = openMessages(AI_STYLE);
    chooseRadio(OWN);
    typeInto(template(), "Hi");
    typeInto(template(), "");
    await leaveEditor();

    expect(isUnsaved()).toBe(false);
    act(unmountAll);
    await wait(LONG);
    expect(saves).toEqual([]);
  });

  it("saves the way back to AI 1 s after the click, and brings the template back with it", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    chooseRadio(AI);
    await wait(time.HALF_SECOND);
    expect(saves).toEqual([]);
    await wait(time.HALF_SECOND);
    expect(saves).toEqual([{ mode: "ai" }]);

    chooseRadio(OWN);
    expect(template().value).toBe(TEMPLATE.text);
    await wait(time.ONE_SECOND);
    expect(saves).toEqual([{ mode: "ai" }, { mode: "template" }]);
  });

  it("sends nothing for a wrong click that is taken back at once", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    chooseRadio(AI);
    chooseRadio(OWN);
    await wait(LONG);

    expect(saves).toEqual([]);
  });

  it("switches to AI also when the template is broken", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(template(), HALF_TYPED);
    chooseRadio(AI);
    await wait(time.ONE_SECOND);

    expect(saves).toEqual([{ mode: "ai" }]);
    expect(isUnsaved()).toBe(false);
  });

  it("never stores an unfinished template on the way to AI", async () => {
    const { api, saves } = openMessages(AI_STYLE);
    await clickWithMouse(radioNamed(OWN));
    await clickWithMouse(template());
    typeInto(template(), HALF_WRITTEN);

    await clickWithMouse(radioNamed(AI));
    expect(saves).toEqual([]);
    await wait(LONG);

    expect(saves).toEqual([]);
    expect(api.stored).toEqual(AI_STYLE);
    expect(isUnsaved()).toBe(false);
  });

  it("stores only the choice of AI after an unfinished edit, also with the keyboard", async () => {
    const { api, saves } = openMessages(TEMPLATE_STYLE);
    typeInto(template(), HALF_WRITTEN);

    for (const passed of [subject(), radioNamed(OWN)]) {
      act(() => passed.focus());
      await wait(time.ONE_SECOND);
    }

    chooseRadio(AI);
    await wait(LONG);

    expect(saves).toEqual([{ mode: "ai" }]);
    expect(api.stored.text).toBe(TEMPLATE.text);
  });

  it("keeps AI messages when the unfinished template is chosen again, until it is left", async () => {
    const { saves } = openMessages(AI_STYLE);
    await clickWithMouse(radioNamed(OWN));
    typeInto(template(), HALF_WRITTEN);
    await clickWithMouse(radioNamed(AI));

    await clickWithMouse(radioNamed(OWN));
    await wait(LONG);
    expect(template().value).toBe(HALF_WRITTEN);
    expect(pageText()).toContain(WAITING);
    expect(saves).toEqual([]);

    typeInto(template(), "Hi, how is it going?");
    await leaveEditor();
    expect(saves).toEqual([{ mode: "template", text: "Hi, how is it going?" }]);
  });

  it("saves a template that was finished before the focus went to the cards", async () => {
    const { saves } = openMessages(TEMPLATE_STYLE);
    typeInto(template(), "Hey {first_name}");
    act(() => radioNamed(OWN).focus());
    await wait(time.ONE_SECOND);
    expect(saves).toEqual([]);

    act(() => radioNamed(OWN).blur());
    await wait(0);
    expect(saves).toEqual([{ mode: "template", text: "Hey {first_name}" }]);
  });
});

describe("a template that a colleague changes while the page is open", () => {
  const THEIRS = { subject: "Their question", text: "Their words" } as const;
  const MINE = { subject: "My question", text: "My words" } as const;

  async function openOutdated(
    style: MessageStyleDto = TEMPLATE_STYLE,
    changes: Partial<typeof THEIRS> = THEIRS,
  ) {
    const page = openMessages(style);
    await wait(time.ONE_SECOND);
    page.api.stored = { ...page.api.stored, ...changes };

    return page;
  }

  function fieldOf(part: "subject" | "text"): HTMLInputElement | HTMLTextAreaElement {
    return part === "subject" ? subject() : template();
  }

  it.each([
    ["text", "subject"],
    ["subject", "text"],
  ] as const)("keeps their %s when the person changes only the %s", async (theirs, mine) => {
    const { api, saves } = await openOutdated(TEMPLATE_STYLE, { [theirs]: THEIRS[theirs] });
    typeInto(fieldOf(mine), MINE[mine]);
    expect(fieldOf(theirs).value, "the page is outdated").toBe(TEMPLATE[theirs]);

    await leaveField();
    await wait(LONG);

    expect(saves).toEqual([{ mode: "template", [mine]: MINE[mine] }]);
    expect(api.stored).toMatchObject({ [mine]: MINE[mine], [theirs]: THEIRS[theirs] });
    expect(fieldOf(theirs).value).toBe(THEIRS[theirs]);
  });

  it("shows their part once the page hears of it, next to the person's own unsent edit", async () => {
    const { api, saves } = await openOutdated();
    typeInto(subject(), MINE.subject);

    await comeBack();
    expect(template().value).toBe(THEIRS.text);
    expect(subject().value).toBe(MINE.subject);
    expect(saves).toEqual([]);

    await leaveField();
    expect(saves).toEqual([{ mode: "template", subject: MINE.subject }]);
    expect(api.stored).toMatchObject({ subject: MINE.subject, text: THEIRS.text });
  });

  it("can still be set back to the words that the page had before", async () => {
    const { saves } = await openOutdated();
    typeInto(subject(), "Your {signal}");
    await comeBack();

    typeInto(template(), TEMPLATE.text);
    expect(template().value).toBe(TEMPLATE.text);
    typeInto(subject(), THEIRS.subject);
    await leaveField();

    expect(saves).toEqual([{ mode: "template", text: TEMPLATE.text }]);
  });

  it("is there after AI and back on a page that never heard of it", async () => {
    const { api, saves } = await openOutdated();

    chooseRadio(AI);
    await wait(time.ONE_SECOND);
    chooseRadio(OWN);
    expect([subject().value, template().value]).toEqual([THEIRS.subject, THEIRS.text]);
    await wait(LONG);

    expect(saves).toEqual([{ mode: "ai" }, { mode: "template" }]);
    expect(api.stored).toMatchObject({ mode: "template", ...THEIRS });
  });

  it("is there after AI and back at once, before the first of the two is answered", async () => {
    const { api, saves } = await openOutdated();

    api.answersAfterMs = time.HALF_SECOND;
    chooseRadio(AI);
    await wait(time.ONE_SECOND);
    chooseRadio(OWN);
    expect(api.stored.mode, "the answer is still on its way").toBe("ai");
    await wait(LONG);

    expect(saves).toEqual([{ mode: "ai" }, { mode: "template" }]);
    expect([subject().value, template().value]).toEqual([THEIRS.subject, THEIRS.text]);
    expect(api.stored).toMatchObject({ mode: "template", ...THEIRS });
  });

  it("is there when the page hears of it while the choice of AI is still being saved", async () => {
    const { api, saves } = await openOutdated(TEMPLATE_STYLE, {});
    api.answersAfterMs = 2 * time.ONE_SECOND;
    chooseRadio(AI);
    await wait(time.ONE_SECOND);
    api.stored = { ...api.stored, ...THEIRS };
    await comeBack();
    chooseRadio(OWN);
    await wait(LONG);

    expect(saves).toEqual([{ mode: "ai" }, { mode: "template" }]);
    expect(api.stored).toMatchObject({ mode: "template", ...THEIRS });
    expect([subject().value, template().value]).toEqual([THEIRS.subject, THEIRS.text]);
  });

  it("is used as it is by a page that still shows AI and the words before", async () => {
    const { api, saves } = await openOutdated({ ...TEMPLATE_STYLE, mode: "ai" });

    chooseRadio(OWN);
    await wait(LONG);

    expect(saves).toEqual([{ mode: "template" }]);
    expect(api.stored).toMatchObject({ mode: "template", ...THEIRS });
    expect([subject().value, template().value]).toEqual([THEIRS.subject, THEIRS.text]);
  });

  it("goes along with an unsent edit that outlives AI and back", async () => {
    const { api, saves } = await openOutdated();
    typeInto(subject(), MINE.subject);
    chooseRadio(AI);
    await wait(time.ONE_SECOND);

    chooseRadio(OWN);
    await wait(LONG);
    expect([subject().value, template().value]).toEqual([MINE.subject, THEIRS.text]);
    expect(saves).toEqual([{ mode: "ai" }]);

    act(() => subject().focus());
    await leaveField();
    expect(saves).toEqual([{ mode: "ai" }, { mode: "template", subject: MINE.subject }]);
    expect(api.stored).toMatchObject({ subject: MINE.subject, text: THEIRS.text });
  });

  it("stays when the person takes back an edit whose answer was lost", async () => {
    const { api } = await openOutdated(TEMPLATE_STYLE, { subject: THEIRS.subject });
    api.losesAnswers = true;
    typeInto(template(), MINE.text);
    await leaveField();
    expect(api.stored.text).toBe(MINE.text);
    expect(pageText()).toContain("Couldn't save your changes");
    api.losesAnswers = false;

    typeInto(template(), TEMPLATE.text);
    await leaveField();

    expect(api.stored).toMatchObject({ subject: THEIRS.subject, text: TEMPLATE.text });
    expect([subject().value, template().value]).toEqual([THEIRS.subject, TEMPLATE.text]);
    expect(isUnsaved()).toBe(false);
  });

  it("is not needed to take away the subject", async () => {
    const { api, saves } = await openOutdated(TEMPLATE_STYLE, { text: THEIRS.text });
    typeInto(subject(), " ");
    await leaveField();

    expect(saves).toEqual([{ mode: "template", subject: null }]);
    expect(api.stored).toMatchObject({ subject: null, text: THEIRS.text });
  });
});
