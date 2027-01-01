// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  CampaignDto,
  OrganizationDto,
  SendingAccountDto,
  SendingDto,
  SequenceDto,
  SequenceStep,
  SequenceStepType,
  SequenceSummaryDto,
} from "@huglead/shared/dtos";
import {
  insertStep,
  ROOT_LINE,
  templateSteps,
  updateStep,
  walkSequence,
  type SequenceStepSettings,
} from "@huglead/shared/sequence";
import { ChangeSequenceBodySchema, SequenceStatusBodySchema } from "@huglead/shared/validators";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SequencePage } from "../../src/components/organizations/sequence/SequencePage";
import { SessionViewerContext, type SessionViewer } from "../../src/hooks/useSessionUser";
import {
  buttonNamed,
  chooseRadio,
  click,
  labelledInput,
  press,
  radioNamed,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import { refusal } from "../support/product-api";
import { campaignOf, productFixture } from "../support/product-fixture";
import { NOBODY, NOWHERE, sequenceFixture } from "../support/sequence-fixture";
import { openSettingsPage } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

type Notify = (text: string, options?: { action: { onClick: () => void } }) => number;

const { address, notFound, toast } = vi.hoisted(() => ({
  address: { search: "" },
  notFound: vi.fn<() => never>(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  toast: {
    dismiss: vi.fn<(id: number) => void>(),
    error: vi.fn<Notify>(),
    success: vi.fn<Notify>(),
  },
}));

vi.mock("sonner", () => ({ toast }));

vi.mock("next/navigation", () => ({
  notFound,
  usePathname: () => "/acme/settings/sequence",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(address.search),
}));

const PRODUCT = productFixture({ name: "Studios", onboardingStep: null, status: "ready" });
const FIRST = campaignOf(PRODUCT);
const SECOND = campaignOf(PRODUCT, { id: "8c2f4f0a-6f4e-4f0f-9f55-3d2d0f5c9b10", name: "Clinics" });
const PICK = "Pick a sequence";
const NAMES = [
  "Warm intro",
  "Straight to connect",
  "Join the conversation",
  "Three emails",
  "Email, then LinkedIn",
  "Two ways in",
  "Slow and steady",
  "Blank",
];

type Answer = (body: unknown) => unknown;

interface OpenOptions {
  answers?: Readonly<Record<string, Answer>>;
  campaign?: CampaignDto;
  organization?: Partial<OrganizationDto>;
  search?: string;
  sequence?: SequenceDto | null;
  summary?: Partial<SequenceSummaryDto>;
  userId?: string;
}

const SENDER = { id: "f3c1f1f0-4b7e-4f6a-8f0a-0f8f3d3c2b11", name: "Ada Lovelace" };

function sendingWith(account: Partial<SendingAccountDto> = {}): SendingDto {
  return {
    accepted: [],
    accounts: [
      {
        id: "3b0b1b7e-0c0b-4a55-9d3b-7b1f5c2d9e10",
        isSlow: false,
        kind: "linkedin",
        name: SENDER.name,
        state: "connected",
        ...account,
      },
    ],
    status: "on",
  };
}

async function open({
  answers = {},
  campaign = FIRST,
  organization,
  search = `campaign=${campaign.id}`,
  sequence = null,
  summary,
  userId = SENDER.id,
}: OpenOptions = {}) {
  address.search = search;
  const viewer: SessionViewer = {
    signOut: () => Promise.resolve(),
    user: {
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      email: "ada@example.com",
      id: userId,
      image: null,
      name: SENDER.name,
    },
  };
  const Page = () =>
    createElement(SessionViewerContext, { value: viewer }, createElement(SequencePage));
  const asked: Record<string, Answer> = {
    "GET sequence": () => sequence,
    "GET sequences": () => ({
      campaigns: [
        {
          campaignId: campaign.id,
          channels: [],
          isEditing: sequence?.isEditing ?? false,
          numbers: NOBODY,
          signedOut: sequence?.signedOut ?? [],
          status: sequence?.status ?? null,
          unavailable: sequence?.unavailable ?? [],
          ...summary,
        },
      ],
      status: "on",
    }),
    ...answers,
  };
  const api = await openSettingsPage(Page, PRODUCT, {
    answers: Object.fromEntries(
      Object.entries(asked).map(([name, answer]) => [
        name,
        (body: unknown) => Promise.resolve(answer(body)),
      ]),
    ),
    campaigns: [SECOND],
    organization,
  });
  await wait(1);
  await wait(1);

  return api;
}

function pageText(): string {
  return document.body.textContent;
}

function heading(): string | undefined {
  return document.querySelector("h1")?.textContent;
}

function radios(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[role=radio]")];
}

function spokenSteps(): string[] {
  return [...document.querySelectorAll("ol li")].map(
    ({ firstChild }) => firstChild?.textContent ?? "",
  );
}

function cards(): string[] {
  return [...document.querySelectorAll("[data-step] [aria-describedby]")].map(
    ({ textContent }) => textContent,
  );
}

function dialogText(): string | null {
  const open = document.querySelectorAll("[role=presentation]:not([inert]) [role=dialog]");
  return [...open].at(-1)?.textContent ?? null;
}

function notes(): string[] {
  return [...document.querySelectorAll("[role=note]")].map(({ textContent }) => textContent);
}

function checkboxNamed(name: string): HTMLElement {
  const label = [...document.querySelectorAll("label")].find(
    ({ textContent }) => textContent === name,
  );
  const box = label?.querySelector("input");

  if (box == null) {
    throw new Error(`No checkbox "${name}"`);
  }

  return box;
}

function card(name: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>("[data-step] [aria-describedby]")].find(
    ({ textContent }) => textContent.startsWith(name),
  );

  if (found === undefined) {
    throw new Error(`No card "${name}"`);
  }

  return found;
}

function menuItem(name: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(({ textContent }) =>
    textContent.startsWith(name),
  );
}

async function pick(name: string): Promise<void> {
  await wait(time.ONE_SECOND);
  act(() => menuItem(name)?.click());
  await wait(time.ONE_SECOND);
}

function bodiesOf(api: Awaited<ReturnType<typeof open>>, name: string): unknown[] {
  return api.calls.filter((call) => call.name === name).map(({ body }) => body);
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve() },
  });
});

afterEach(() => {
  unmountAll();
  sessionStorage.clear();
  Reflect.deleteProperty(document, "fonts");
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("a campaign without a sequence", () => {
  it("offers the eight sequences, and opens the chosen one on the canvas", async () => {
    const picked = sequenceFixture({ steps: templateSteps("emails") });
    const api = await open({ answers: { "POST sequence": () => picked } });

    expect(heading()).toBe(PICK);
    expect(radios()).toHaveLength(NAMES.length);
    expect(NAMES.map((name) => radioNamed(name).textContent.includes(name))).not.toContain(false);
    expect(radioNamed("Warm intro").getAttribute("aria-checked")).toBe("true");
    expect(radios().filter(({ textContent }) => textContent.includes("Recommended"))).toEqual([
      radioNamed("Warm intro"),
    ]);

    chooseRadio("Three emails");
    click(buttonNamed("Continue"));
    await wait(1);

    expect(api.calls.filter(({ name }) => name === "POST sequence")).toEqual([
      { body: { template: "emails", version: 0 }, name: "POST sequence" },
    ]);
    expect(heading()).toBe(FIRST.name);
    expect(pageText()).toContain("Draft");
    expect(cards()).toEqual(["Email", "Follow-up", "Follow-up"]);
  });

  it("keeps the choice when it couldn't be saved, and says so", async () => {
    await open({
      answers: {
        "POST sequence": () => refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST),
      },
    });

    chooseRadio("Two ways in");
    click(buttonNamed("Continue"));
    await wait(1);

    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Couldn't save the sequence. Try again.");
    expect(heading()).toBe(PICK);
    expect(radioNamed("Two ways in").getAttribute("aria-checked")).toBe("true");
  });

  it("shows the newest steps when somebody else was faster", async () => {
    let stored: SequenceDto | null = null;
    await open({
      answers: {
        "GET sequence": () => stored,
        "POST sequence": () => refusal(errors.SEQUENCE_CHANGED, httpStatus.CONFLICT),
      },
    });
    stored = sequenceFixture({ steps: templateSteps("direct") });

    click(buttonNamed("Continue"));
    await wait(1);
    await wait(1);

    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "Somebody else changed the steps. This is the newest version.",
    );
    expect(cards()[0]).toBe("Connect");
  });

  it("is an empty canvas for a member", async () => {
    await open({ organization: { viewerRole: "member" } });

    expect(heading()).toBe(FIRST.name);
    expect(radios()).toEqual([]);
    expect(pageText()).toContain("New lead");
    expect(spokenSteps()).toEqual([]);
  });

  it("can't get one while the plan has lapsed", async () => {
    const api = await open({ organization: { accessState: "restricted" } });

    expect(radios()).toHaveLength(NAMES.length);
    expect(buttonNamed("Continue").disabled).toBe(true);
    expect(api.names()).not.toContain("GET sequence");
  });
});

describe("a campaign with a sequence", () => {
  const sequence = sequenceFixture({ steps: templateSteps("warm") });

  it("shows it to a member too", async () => {
    await open({ campaign: SECOND, organization: { viewerRole: "member" }, sequence });

    expect(heading()).toBe(SECOND.name);
    expect(spokenSteps()).toContain("Not accepted after 7 days: Withdraw invitation");
  });

  it("says that the steps are kept while the plan has lapsed", async () => {
    await open({ organization: { accessState: "restricted" }, sequence });

    expect(heading()).toBe(FIRST.name);
    expect(pageText()).toContain("The steps are kept");
    expect(spokenSteps()).toEqual([]);
  });

  it("says that it couldn't be loaded, and loads with Try again", async () => {
    let isDown = true;
    await open({
      answers: {
        "GET sequence": () =>
          isDown ? refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST) : sequence,
      },
      sequence,
    });
    await wait(time.ONE_MINUTE);
    expect(pageText()).toContain("We couldn't load this page.");
    isDown = false;

    click(buttonNamed("Try again"));
    await wait(1);

    expect(cards()).toHaveLength(6);
  });
});

describe("editing the steps", () => {
  const FIRST_PLACE = { index: 0, line: ROOT_LINE };

  function oneStep(type: SequenceStepType, settings: SequenceStepSettings = {}): SequenceStep[] {
    const { id, steps } = insertStep([], FIRST_PLACE, type);
    return updateStep(steps, id, settings);
  }

  async function edit(steps: SequenceStep[], answers: Readonly<Record<string, Answer>> = {}) {
    let stored = sequenceFixture({ steps });
    const past: SequenceStep[][] = [];
    const store = (next: SequenceStep[]) => {
      stored = sequenceFixture({
        canUndo: past.length > 0,
        steps: next,
        version: stored.version + 1,
      });
      return stored;
    };
    const api = await open({
      answers: {
        "GET sequence": () => stored,
        "POST undo": () => store(past.pop() ?? []),
        "PUT steps": (body) => {
          past.push(stored.steps);
          return store(ChangeSequenceBodySchema.parse(body).steps);
        },
        ...answers,
      },
      sequence: stored,
    });

    return {
      saves: () => api.names().filter((name) => !name.startsWith("GET")),
      steps: () => stored.steps,
    };
  }

  function area(): HTMLTextAreaElement {
    const found = document.querySelector("textarea");

    if (found === null) {
      throw new Error("There is no text to write");
    }

    return found;
  }

  function lastAction(notify: typeof toast.error): (() => void) | undefined {
    return notify.mock.lastCall?.[1]?.action.onClick;
  }

  function dialog(): Element | null {
    return document.querySelector("[role=presentation]:not([inert]) [role=dialog]");
  }

  async function editWithTeammate(steps: SequenceStep[], save?: Answer) {
    let newest = sequenceFixture({ steps });
    await edit(steps, {
      "GET sequence": () => newest,
      ...(save === undefined ? {} : { "PUT steps": save }),
    });

    return async (changed: SequenceStep[]) => {
      newest = sequenceFixture({ canUndo: true, steps: changed, version: 5 });
      act(() => window.dispatchEvent(new Event("visibilitychange")));
      await wait(time.ONE_SECOND);
    };
  }

  it("starts a blank sequence with the list of steps, and saves the picked one", async () => {
    const blank = sequenceFixture();
    const { saves, steps } = await edit([], {
      "GET sequence": () => null,
      "POST sequence": () => blank,
    });
    click(radioNamed("Blank"));
    click(buttonNamed("Continue"));
    await pick("Email");

    expect(cards()).toEqual(["Email"]);
    expect(steps().map(({ type }) => type)).toEqual(["email"]);
    expect(saves()).toEqual(["POST sequence", "PUT steps"]);
  });

  it("deletes a step with its path, and brings both back with Undo", async () => {
    const { saves, steps } = await edit(templateSteps("warm"));
    const before = cards();
    click(buttonNamed("More for Connect"));
    await pick("Delete");

    expect(cards()).not.toContain("Withdraw invitation");
    expect(toast.success.mock.lastCall?.[0]).toMatch(/^Connect and \d+ more deleted$/);

    act(() => lastAction(toast.success)?.());
    await wait(1);

    expect(cards()).toEqual(before);
    expect(steps()).toHaveLength(templateSteps("warm").length);
    expect(saves()).toEqual(["PUT steps", "POST undo"]);
  });

  it("changes the timing on the card", async () => {
    const { steps } = await edit(oneStep("visit"));
    click(buttonNamed("Right away, change the timing"));
    await wait(time.ONE_SECOND);
    chooseRadio("Specific time");
    await wait(2 * time.ONE_SECOND);

    expect(steps()[0]?.wait.kind).toBe("fixed");
    expect(document.querySelector("[data-step]")?.textContent).not.toContain("Right away");
  });

  it("saves an own text once the typing stops, and says what is wrong with it", async () => {
    const { saves, steps } = await edit(oneStep("email"));
    click(card("Email"));
    chooseRadio("My own text");
    await wait(1);
    typeInto(area(), "Hi");
    typeInto(area(), "Hi {nobody}");
    await wait(time.ONE_SECOND);
    expect(saves()).toHaveLength(1);

    await wait(time.ONE_SECOND);

    expect(saves()).toHaveLength(2);
    expect(steps()[0]).toMatchObject({ mode: "own", text: "Hi {nobody}" });
    expect(area().getAttribute("aria-invalid")).toBe("true");
    expect(card("Email").textContent).toContain("{nobody}");
  });

  it("shows the user's HTML in frames that can't run anything", async () => {
    const html = "<p>Hi</p><script>alert(1)</script>";
    await edit(oneStep("email", { format: "html", html, mode: "own", subject: "Hello" }));
    click(card("Email"));
    click(buttonNamed("Edit HTML"));
    typeInto(area(), `${html}<b>Bye</b>`);
    await wait(1);
    const frames = [...document.querySelectorAll("iframe")];

    expect(frames.filter(({ srcdoc }) => srcdoc.endsWith("<b>Bye</b>"))).not.toEqual([]);
    expect(frames.map((frame) => frame.getAttribute("sandbox"))).toEqual(frames.map(() => ""));
  });

  it("moves a step with the keyboard, and says where it is", async () => {
    const { steps } = await edit(templateSteps("warm"));
    act(() => card("Like a post").focus());
    press(" ");
    press("ArrowUp");

    expect(document.querySelector("[aria-live=polite]")?.textContent).toBe(
      "Moved. Like a post, place 1 of 5.",
    );

    press(" ");
    await wait(1);

    expect(cards()[0]).toBe("Like a post");
    expect(steps()[0]?.type).toBe("like");
  });

  it("goes back to the saved steps when saving fails, and saves with Retry", async () => {
    let isDown = true;
    const first = oneStep("visit");
    const { saves } = await edit(first, {
      "PUT steps": (body) =>
        isDown
          ? refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST)
          : sequenceFixture({ ...ChangeSequenceBodySchema.parse(body), canUndo: true, version: 2 }),
    });
    click(buttonNamed("More for Visit profile"));
    await pick("Delete");

    expect(toast.error.mock.lastCall?.[0]).toBe("Couldn't save. Try again.");
    expect(cards()).toEqual(["Visit profile"]);

    isDown = false;
    act(() => lastAction(toast.error)?.());
    await wait(1);

    expect(cards()).toEqual([]);
    expect(saves()).toEqual(["PUT steps", "PUT steps"]);
  });

  it("shows the newest steps when somebody else changed them", async () => {
    let newest = sequenceFixture({ steps: oneStep("visit") });
    await edit(newest.steps, {
      "GET sequence": () => newest,
      "PUT steps": () => refusal(errors.SEQUENCE_CHANGED, httpStatus.CONFLICT),
    });
    newest = sequenceFixture({ steps: oneStep("follow"), version: 5 });
    click(buttonNamed("More for Visit profile"));
    await pick("Delete");

    expect(toast.error.mock.lastCall?.[0]).toBe(
      "Somebody else changed the steps. This is the newest version.",
    );
    expect(cards()).toEqual(["Follow"]);
  });

  it.each([
    { action: "Retry", isDown: true, notify: toast.error },
    { action: "Undo", isDown: false, notify: toast.success },
  ])("takes $action away once somebody else's steps are here", async ({ isDown, notify }) => {
    const notice = 7;
    const changeElsewhere = await editWithTeammate(oneStep("visit"), () =>
      isDown
        ? refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST)
        : sequenceFixture({ canUndo: true, version: 2 }),
    );
    notify.mockReturnValueOnce(notice);
    click(buttonNamed("More for Visit profile"));
    await pick("Delete");
    expect(lastAction(notify)).toBeDefined();
    expect(toast.dismiss).not.toHaveBeenCalledWith(notice);

    await changeElsewhere(oneStep("follow"));

    expect(cards()).toEqual(["Follow"]);
    expect(toast.dismiss).toHaveBeenCalledWith(notice);
  });

  it("forgets the HTML editor when somebody else deletes its email", async () => {
    const html = { format: "html", html: "<p>Hi</p>", mode: "own", subject: "Hello" } as const;
    const changeElsewhere = await editWithTeammate(oneStep("email", html));
    click(card("Email"));
    click(buttonNamed("Edit HTML"));
    await wait(1);
    expect(dialog()).not.toBeNull();

    await changeElsewhere(oneStep("email", html));
    expect(dialog()).toBeNull();

    click(card("Email"));
    await wait(time.ONE_SECOND);
    expect(dialog()).toBeNull();

    press("Delete");
    expect(cards()).toEqual([]);
  });

  it("forgets the things to fix when somebody else fixes the last one", async () => {
    const changeElsewhere = await editWithTeammate(oneStep("email", { mode: "own", subject: "" }));
    click(buttonNamed("Check and start"));
    await wait(1);
    expect(dialog()).not.toBeNull();

    await changeElsewhere(oneStep("visit"));
    expect(dialog()).toBeNull();

    act(() => card("Visit profile").focus());
    press("Delete");
    expect(cards()).toEqual([]);
  });

  it("doesn't start steps that somebody else has just broken", async () => {
    const changeElsewhere = await editWithTeammate(oneStep("visit"));
    click(buttonNamed("Check and start"));
    await wait(1);
    expect(dialogText()).toContain("Ready to start?");

    await changeElsewhere(oneStep("email", { mode: "own", subject: "" }));
    expect(dialogText()).toBeNull();
  });

  it("lists what is left to fix, and opens the right field", async () => {
    await edit(oneStep("email", { mode: "own", subject: "", text: "Hi {nobody}" }));
    const fix = async (index: number) => {
      click(buttonNamed("Check and start"));
      await wait(1);
      expect(dialog()?.textContent).toContain("2 things to fix");
      const line = dialog()?.querySelectorAll("li")[index];
      click(buttonNamed("Fix", line));
      await wait(time.ONE_SECOND);
    };

    await fix(1);
    expect(document.activeElement).toBe(area());

    await fix(0);
    expect(document.activeElement).toBe(labelledInput("Subject"));
  });

  it("opens a step that stands at a wrong place at the reason", async () => {
    await edit(oneStep("message"));
    click(buttonNamed("Check and start"));
    await wait(1);
    click(buttonNamed("Fix"));
    await wait(time.ONE_SECOND);

    expect(document.activeElement).toBe(document.querySelector("aside[aria-label=Message]"));
  });
});

describe("starting the sequence", () => {
  const LINK = "https://auth.unipile.test/start";
  const STEPS = (["visit", "connect"] as const).reduce<SequenceStep[]>(
    (steps, type) => insertStep(steps, { index: steps.length, line: ROOT_LINE }, type).steps,
    [],
  );

  interface StartOptions {
    account?: Partial<SendingAccountDto>;
    answers?: Readonly<Record<string, Answer>>;
    sending?: Answer;
  }

  async function check({ account, answers = {}, sending }: StartOptions = {}) {
    let stored = sequenceFixture({ newLeads: 26, steps: STEPS });
    const api = await open({
      answers: {
        "GET sending": sending ?? (() => sendingWith(account)),
        "GET sequence": () => stored,
        "POST start": () => {
          stored = { ...stored, newLeads: 0, sender: SENDER, status: "running" };
          return stored;
        },
        "PUT steps": (body) => {
          const { steps } = ChangeSequenceBodySchema.parse(body);
          stored = { ...stored, canUndo: true, steps, version: stored.version + 1 };
          return stored;
        },
        ...answers,
      },
      sequence: stored,
    });
    click(buttonNamed("Check and start"));
    await wait(1);

    return api;
  }

  it("says what happens today and from where, and starts it", async () => {
    const api = await check();
    expect(dialogText()).toBe(
      "Ready to start?Today26 leads, 26 profile visits" +
        "LinkedInDaily limit10 invitationsSent fromAda LovelaceKeep editingStart",
    );

    click(buttonNamed("Start"));
    await wait(1);
    await wait(1);

    expect(api.calls.filter(({ name }) => name === "POST start")).toEqual([
      {
        body: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, version: 1 },
        name: "POST start",
      },
    ]);
    expect(dialogText()).toBeNull();
    expect(pageText()).toContain("Running");
    expect(buttonNamed("Pause").disabled).toBe(false);
  });

  it("goes back to the steps with Keep editing", async () => {
    const api = await check();
    click(buttonNamed("Keep editing"));
    await wait(time.ONE_SECOND);

    expect(dialogText()).toBeNull();
    expect(api.names()).not.toContain("POST start");
  });

  it("starts the newest steps, once the last change is saved", async () => {
    const answer = Promise.withResolvers<unknown>();
    const api = await check({ answers: { "PUT steps": () => answer.promise } });
    click(buttonNamed("Keep editing"));
    await wait(time.ONE_SECOND);
    act(() => document.querySelector<HTMLElement>("[data-step] [aria-describedby]")?.focus());
    press("Delete");
    click(buttonNamed("Check and start"));
    await wait(1);

    click(buttonNamed("Start"));
    await wait(1);
    expect(api.names()).not.toContain("POST start");
    expect(buttonNamed("Keep editing").disabled).toBe(true);

    answer.resolve(sequenceFixture({ canUndo: true, steps: STEPS.slice(1), version: 2 }));
    await wait(1);
    await wait(1);
    expect(api.calls.find(({ name }) => name === "POST start")?.body).toMatchObject({ version: 2 });
  });

  it("closes when the last change can't be saved, since the steps are other ones now", async () => {
    const api = await check({
      answers: {
        "PUT steps": async () => {
          await new Promise((resolve) => setTimeout(resolve, time.FIVE_SECONDS));
          return refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST);
        },
      },
    });
    click(buttonNamed("Keep editing"));
    await wait(time.ONE_SECOND);
    act(() => document.querySelector<HTMLElement>("[data-step] [aria-describedby]")?.focus());
    press("Delete");
    click(buttonNamed("Check and start"));
    await wait(1);
    click(buttonNamed("Start"));
    await wait(time.TEN_SECONDS);

    expect(dialogText()).toBeNull();
    expect(cards()).toHaveLength(STEPS.length);
    expect(api.names()).not.toContain("POST start");
  });

  it("can't start before LinkedIn is connected, which leads back to this sequence", async () => {
    const assign = vi.spyOn(window.location, "assign").mockReturnValue();
    const api = await check({
      account: { name: null, state: "not_connected" },
      answers: { "POST connections": () => ({ link: LINK }) },
    });
    expect(dialogText()).toContain("Sent fromNot connectedConnect");
    expect(buttonNamed("Start").disabled).toBe(true);

    click(buttonNamed("Connect", document.querySelector("[role=dialog] section") ?? document));
    await wait(1);
    expect(dialogText()).toContain("Before you connect LinkedIn");
    click(checkboxNamed("I understand I could lose my account."));
    click(buttonNamed("Go to Unipile"));
    await wait(1);

    expect(api.calls.filter(({ name }) => name === "POST connections")).toEqual([
      { body: { campaignId: FIRST.id, kind: "linkedin" }, name: "POST connections" },
    ]);
    expect(assign).toHaveBeenCalledExactlyOnceWith(LINK);
  });

  it("offers to sign in again, without the warning they know", async () => {
    const assign = vi.spyOn(window.location, "assign").mockReturnValue();
    await check({
      account: { name: null, state: "signed_out" },
      answers: { "POST connections": () => ({ link: LINK }) },
    });
    click(buttonNamed("Sign in again"));
    await wait(1);

    expect(assign).toHaveBeenCalledExactlyOnceWith(LINK);
    expect(buttonNamed("Signing in\u2026").disabled).toBe(true);
  });

  it("is ready again when they are back from the login", async () => {
    const back = `campaign=${FIRST.id}&account_id=acc_1&state=s_1`;
    window.history.replaceState(null, "", `/acme/settings/sequence?${back}`);
    const api = await open({
      answers: {
        "GET sending": () => sendingWith({ name: null }),
        "POST confirm": () => null,
      },
      search: back,
      sequence: sequenceFixture({ newLeads: 1, steps: STEPS }),
    });
    await wait(1);

    expect(window.location.search).toBe(`?campaign=${FIRST.id}`);
    expect(api.calls.find(({ name }) => name === "POST confirm")?.body).toEqual({
      accountId: "acc_1",
      state: "s_1",
    });
    expect(dialogText()).toContain("Today1 lead, 1 profile visit");
    expect(dialogText()).toContain("Sent fromConnected");
    expect(buttonNamed("Start").disabled).toBe(false);
  });

  it("says that the login didn't work", async () => {
    await open({
      search: `campaign=${FIRST.id}&error_type=refused`,
      sequence: sequenceFixture({ steps: STEPS }),
    });

    expect(toast.error).toHaveBeenCalledExactlyOnceWith("That didn't work. Try again.");
  });

  it("says when sending isn't set up", async () => {
    await check({ sending: () => ({ status: "unavailable" }) });

    expect(dialogText()).toContain(
      "Sending isn't available yet. Huglead's Unipile key is missing.",
    );
    expect(buttonNamed("Start").disabled).toBe(true);
  });

  it("asks again for accounts that couldn't be loaded", async () => {
    let isDown = true;
    await check({
      sending: () =>
        isDown ? refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST) : sendingWith(),
    });
    await wait(time.ONE_MINUTE);
    expect(dialogText()).toContain("We couldn't load your accounts.");
    isDown = false;

    click(buttonNamed("Try again"));
    await wait(1);
    expect(buttonNamed("Start").disabled).toBe(false);
  });

  it("stays open when it can't be started, and says why", async () => {
    await check({
      answers: {
        "POST start": () => refusal(errors.SEQUENCE_ACCOUNTS_NEEDED, httpStatus.CONFLICT),
      },
    });
    click(buttonNamed("Start"));
    await wait(time.ONE_SECOND);

    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Sign in to your accounts first.");
    expect(buttonNamed("Start").disabled).toBe(false);
  });
});

describe("a sequence that was started", () => {
  const { id: inviteId, steps } = insertStep([], { index: 0, line: ROOT_LINE }, "connect");
  const running = sequenceFixture({
    people: {
      ...NOWHERE,
      accepted: { [inviteId]: 2 },
      all: 29,
      declined: { [inviteId]: 24 },
      ends: { [inviteId]: 24, [ROOT_LINE]: 2 },
      steps: { [inviteId]: 3 },
    },
    sender: SENDER,
    status: "running",
    steps,
  });

  it("counts who is where, and lets nobody change the steps", async () => {
    await open({ sequence: running });

    expect(
      [...document.querySelectorAll("[data-people]")].map(
        (button) => button.getAttribute("aria-label") ?? button.textContent,
      ),
    ).toEqual([
      "New lead, everybody who came in",
      "Connect, 3 on this step",
      "2finished",
      "24finished",
    ]);
    expect(pageText()).toContain("2accepted");
    expect(pageText()).toContain("24not accepted after 7 days");
    expect(pageText()).not.toContain("Check and start");
  });

  it("is held with Pause, and goes on with Resume", async () => {
    let stored = running;
    const api = await open({
      answers: {
        "GET sequence": () => stored,
        "PUT status": (body) => {
          stored = { ...running, status: SequenceStatusBodySchema.parse(body).status };
          return stored;
        },
      },
      sequence: running,
    });

    click(buttonNamed("Pause"));
    await wait(1);
    await wait(1);
    expect(notes()).toEqual(["Paused."]);
    expect(pageText()).not.toContain("Running");

    click(buttonNamed("Resume"));
    await wait(1);
    await wait(1);
    expect(notes()).toEqual([]);
    expect(pageText()).toContain("Running");
    expect(api.calls.filter(({ name }) => name === "PUT status").map(({ body }) => body)).toEqual([
      { status: "paused" },
      { status: "running" },
    ]);
  });

  it("goes on running when it can't be paused, and says so", async () => {
    await open({
      answers: {
        "PUT status": () => refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST),
      },
      sequence: running,
    });
    click(buttonNamed("Pause"));
    await wait(1);

    expect(toast.error).toHaveBeenCalledExactlyOnceWith("That didn't work. Try again.");
    expect(buttonNamed("Pause").disabled).toBe(false);
  });

  const signedOut: SequenceDto = { ...running, signedOut: ["linkedin"] };

  it("tells the sender that they are signed out, with the way back in", async () => {
    const assign = vi.spyOn(window.location, "assign").mockReturnValue();
    await open({
      answers: {
        "GET sending": () => sendingWith({ name: null, state: "signed_out" }),
        "POST connections": () => ({ link: "https://auth.unipile.test/start" }),
      },
      sequence: { ...signedOut, status: "paused" },
    });
    await wait(1);

    expect(notes()).toEqual(["Paused.", "LinkedIn signed you out.Sign in again"]);
    click(buttonNamed("Sign in again"));
    await wait(1);
    expect(assign).toHaveBeenCalledOnce();
  });

  it("says nothing any more once the account is back", async () => {
    await open({ answers: { "GET sending": () => sendingWith() }, sequence: signedOut });
    await wait(1);

    expect(notes()).toEqual([]);
    expect(pageText()).toContain("Running");
  });

  it.each([
    { user: "another-admin", viewerRole: "admin" },
    { user: SENDER.id, viewerRole: "member" },
  ] as const)("shows $viewerRole $user the signed out account without a button", async (viewer) => {
    await open({
      organization: { viewerRole: viewer.viewerRole },
      sequence: signedOut,
      userId: viewer.user,
    });

    expect(notes()).toEqual([
      viewer.user === SENDER.id ? "LinkedIn signed you out." : "LinkedIn signed Ada out.",
    ]);
    expect(pageText()).toContain("Signed out");
    expect(pageText()).not.toContain("Sign in again");
    expect(pageText().includes("Pause")).toBe(viewer.viewerRole === "admin");
  });

  const unavailable: SequenceDto = { ...running, unavailable: ["linkedin"] };

  it.each([
    { user: SENDER.id, viewerRole: "admin" },
    { user: "another-admin", viewerRole: "admin" },
    { user: SENDER.id, viewerRole: "member" },
  ] as const)("tells $viewerRole $user what doesn't work, and only that", async (viewer) => {
    await open({
      answers: { "GET sending": () => sendingWith({ state: "unreachable" }) },
      organization: { viewerRole: viewer.viewerRole },
      sequence: unavailable,
      userId: viewer.user,
    });
    await wait(1);

    expect(notes()).toEqual(["LinkedIn isn't available right now."]);
    expect(pageText()).toContain("Interrupted");
    expect(pageText()).not.toContain("Running");
  });

  it("runs again as soon as LinkedIn does", async () => {
    let state: SendingAccountDto["state"] = "unavailable";
    await open({
      answers: { "GET sending": () => sendingWith({ state }) },
      sequence: unavailable,
    });
    await wait(1);
    expect(pageText()).toContain("Interrupted");

    state = "connected";
    await wait(time.THIRTY_SECONDS);
    expect(notes()).toEqual([]);
    expect(pageText()).toContain("Running");
  });
});

describe("editing a started sequence", () => {
  const STEPS = templateSteps("warm");
  const idOf = (type: SequenceStepType) =>
    walkSequence(STEPS).find(({ step }) => step.type === type)?.step.id ?? "";
  const PASSED = ["visit", "like", "connect"] as const;
  const running = sequenceFixture({
    people: { ...NOWHERE, all: 3, steps: { [idOf("connect")]: 3 } },
    sender: SENDER,
    status: "running",
    steps: STEPS,
  });
  const editing: SequenceDto = { ...running, isEditing: true, passed: PASSED.map(idOf) };
  const WAITS = "Sending waits while you edit.";

  async function edit(
    start: SequenceDto = editing,
    { answers = {}, ...options }: OpenOptions = {},
  ) {
    let stored = start;
    const store = (next: Partial<SequenceDto>) => {
      stored = { ...stored, ...next };
      return stored;
    };
    const api = await open({
      answers: {
        "GET sequence": () => stored,
        "POST done": () => store({ isEditing: false, passed: [] }),
        "POST edit": () => store({ isEditing: true, passed: editing.passed }),
        "PUT steps": (body) =>
          store({
            canUndo: true,
            steps: ChangeSequenceBodySchema.parse(body).steps,
            version: stored.version + 1,
          }),
        ...answers,
      },
      ...options,
      sequence: start,
    });

    return { api, store };
  }

  function addPlaces(): (string | null)[] {
    return [...document.querySelectorAll("[data-place]")].map((button) =>
      button.getAttribute("data-place"),
    );
  }

  it("opens the steps with Edit steps, and shows the people again after Done", async () => {
    const { api } = await edit(running);
    click(buttonNamed("Edit steps"));
    await wait(1);
    await wait(1);

    expect(notes()).toEqual([WAITS]);
    expect(pageText()).toContain("Editing");
    expect(pageText()).not.toContain("Running");
    expect(cards()).toHaveLength(6);
    expect(document.querySelector("[data-people]")).toBeNull();
    expect(pageText()).not.toContain("Check and start");

    click(buttonNamed("Done"));
    await wait(1);
    await wait(1);

    expect(bodiesOf(api, "POST done")).toEqual([{ version: 1 }]);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Saved");
    expect(notes()).toEqual([]);
    expect(pageText()).toContain("Running");
    expect(document.querySelectorAll("[data-people]")).not.toHaveLength(0);
  });

  function announced(): string | undefined {
    return document.querySelector("[role=status]")?.textContent;
  }

  it("hands the focus from Edit steps to Done and back, and says that editing began", async () => {
    const answer = Promise.withResolvers<unknown>();
    const { store } = await edit(running, { answers: { "POST done": () => answer.promise } });
    const announcer = document.querySelector("[role=status]");
    expect(announced()).toBe("");

    click(buttonNamed("Edit steps"));
    await wait(1);
    await wait(1);
    expect(document.activeElement).toBe(buttonNamed("Done"));
    expect(announced()).toBe(WAITS);
    expect(document.querySelector("[role=status]")).toBe(announcer);

    click(buttonNamed("Done"));
    await wait(1);
    answer.resolve(store({ isEditing: false, passed: [] }));
    await wait(1);
    await wait(1);
    expect(document.activeElement).toBe(buttonNamed("Edit steps"));
    expect(announced()).toBe("");
  });

  it("leaves the focus alone when somebody else begins to edit, and is done", async () => {
    const { store } = await edit(running);
    act(() => buttonNamed("Edit steps").focus());
    store({ isEditing: true, passed: editing.passed });
    await wait(time.THIRTY_SECONDS);
    expect(announced()).toBe(WAITS);
    expect(document.activeElement).toBe(document.body);

    act(() => buttonNamed("Done").focus());
    store({ isEditing: false, passed: [] });
    await wait(time.THIRTY_SECONDS);
    expect(pageText()).toContain("Running");
    expect(document.activeElement).toBe(document.body);
  });

  it("gives Done the focus back when it didn't work, and not later", async () => {
    const answer = Promise.withResolvers<unknown>();
    const { store } = await edit(editing, { answers: { "POST done": () => answer.promise } });
    const done = buttonNamed("Done");
    act(() => done.click());
    await wait(1);
    // A browser takes the focus from a disabled button, and happy-dom doesn't.
    expect(done.disabled).toBe(true);
    expect(document.activeElement).toBe(document.body);

    answer.resolve(refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST));
    await wait(1);
    await wait(1);
    expect(document.activeElement).toBe(done);

    store({ isEditing: false, passed: [] });
    await wait(time.THIRTY_SECONDS);
    expect(document.activeElement).toBe(document.body);
  });

  it("stays paused after Done", async () => {
    await edit({ ...editing, status: "paused" });
    expect(notes()).toEqual([WAITS]);

    click(buttonNamed("Done"));
    await wait(1);
    await wait(1);

    expect(notes()).toEqual(["Paused."]);
    expect(dialogText()).toBeNull();
  });

  it("goes on running when nobody can edit it, and says so", async () => {
    await edit(running, {
      answers: {
        "POST edit": () => refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST),
      },
    });
    click(buttonNamed("Edit steps"));
    await wait(1);

    expect(toast.error).toHaveBeenCalledExactlyOnceWith("That didn't work. Try again.");
    expect(pageText()).toContain("Running");
    expect(buttonNamed("Edit steps").disabled).toBe(false);
  });

  it("offers a place only behind the steps that leads came to", async () => {
    await edit();

    expect(new Set(addPlaces())).toEqual(
      new Set([
        `${ROOT_LINE}/3`,
        `${ROOT_LINE}/4`,
        `${ROOT_LINE}/5`,
        `${idOf("connect")}/0`,
        `${idOf("connect")}/1`,
        `${idOf("message")}/0`,
        `${idOf("email")}/0`,
      ]),
    );
  });

  it("keeps a step that leads came to, and says why", async () => {
    const { api } = await edit();
    const why = "Leads already came through here";
    const connect = card("Connect");
    act(() => connect.focus());
    press("Delete");
    press(" ");
    press("ArrowDown");
    press(" ");
    expect(connect.getAttribute("aria-describedby")).toBe(
      [...document.querySelectorAll("p")].find(({ textContent }) => textContent === why)?.id,
    );

    click(buttonNamed("More for Visit profile"));
    await wait(time.ONE_SECOND);
    expect(menuItem("Delete")?.getAttribute("aria-disabled")).toBe("true");
    expect(menuItem("Delete")?.textContent).toBe(`Delete${why}`);
    expect(menuItem("Duplicate")?.getAttribute("aria-disabled")).toBe("true");

    click(connect);
    await wait(time.ONE_SECOND);
    const panel = document.querySelector("aside[aria-label=Connect]") ?? document;
    expect(buttonNamed("Delete", panel).getAttribute("aria-disabled")).toBe("true");
    click(buttonNamed("Delete", panel));
    await wait(time.ONE_SECOND);

    expect(cards()).toHaveLength(6);
    expect(api.names()).not.toContain("PUT steps");
  });

  it("changes the settings of a step that leads came to", async () => {
    const { api } = await edit();
    click(card("Connect"));
    click(buttonNamed("More"));
    click(buttonNamed("Done", document.querySelector("header") ?? document));
    await wait(1);
    await wait(1);
    await wait(1);

    expect(api.names().filter((name) => !name.startsWith("GET"))).toEqual([
      "PUT steps",
      "POST done",
    ]);
    expect(bodiesOf(api, "POST done")).toEqual([{ version: 2 }]);
    expect(pageText()).toContain("not accepted after 8 days");
  });

  it("stays open when the last change can't be saved", async () => {
    const { api } = await edit(editing, {
      answers: {
        "PUT steps": () => refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST),
      },
    });
    click(card("Connect"));
    click(buttonNamed("More"));
    click(buttonNamed("Done", document.querySelector("header") ?? document));
    await wait(1);
    await wait(1);

    expect(api.names()).not.toContain("POST done");
    expect(toast.error.mock.lastCall?.[0]).toBe("Couldn't save. Try again.");
    expect(notes()).toEqual([WAITS]);
  });

  it("saves the change that got lost first when Done is pressed again", async () => {
    let isDown = true;
    const { api } = await edit(editing, {
      answers: {
        "PUT steps": (body) =>
          isDown
            ? refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST)
            : { ...editing, ...ChangeSequenceBodySchema.parse(body), version: 2 },
      },
    });
    const done = buttonNamed("Done");
    const pressDone = async () => {
      click(done);
      await wait(1);
      await wait(1);
      await wait(1);
    };
    click(card("Connect"));
    click(buttonNamed("More"));
    await pressDone();
    expect(api.names()).not.toContain("POST done");

    isDown = false;
    await pressDone();

    const [lost, saved] = bodiesOf(api, "PUT steps");
    expect(saved).toEqual(lost);
    expect(bodiesOf(api, "POST done")).toEqual([{ version: 2 }]);
  });

  const NOTICE = 7;

  async function deleteEmail() {
    const page = await edit();
    toast.success.mockReturnValueOnce(NOTICE);
    act(() => card("Email").focus());
    press("Delete");
    await wait(time.ONE_SECOND);
    expect(toast.success.mock.lastCall?.[1]?.action).toBeDefined();
    expect(toast.dismiss).not.toHaveBeenCalledWith(NOTICE);

    return page;
  }

  it("takes Undo away with Done", async () => {
    await deleteEmail();
    click(buttonNamed("Done"));
    await wait(1);
    await wait(1);

    expect(pageText()).toContain("Running");
    expect(toast.dismiss).toHaveBeenCalledWith(NOTICE);
  });

  it("takes Undo away once somebody else is done", async () => {
    const { store } = await deleteEmail();
    store({ isEditing: false, passed: [] });
    await wait(time.THIRTY_SECONDS);

    expect(pageText()).toContain("Running");
    expect(toast.dismiss).toHaveBeenCalledWith(NOTICE);
  });

  it("leaves Undo there for whoever goes to another page", async () => {
    await deleteEmail();
    unmountAll();

    expect(toast.dismiss).not.toHaveBeenCalledWith(NOTICE);
  });

  it("lists what is left to fix instead of going on", async () => {
    const broken = updateStep(STEPS, idOf("email"), { mode: "own", subject: "" });
    const { api } = await edit({ ...editing, steps: broken });
    click(buttonNamed("Done"));
    await wait(1);

    expect(dialogText()).toContain("1 thing to fix");
    expect(api.names()).not.toContain("POST done");
  });

  it("lets nobody change a step while it is finishing", async () => {
    const answer = Promise.withResolvers<unknown>();
    const { api } = await edit(
      { ...editing, canRedo: true, canUndo: true },
      {
        answers: { "POST done": () => answer.promise },
      },
    );
    click(buttonNamed("Done"));
    await wait(1);

    expect(card("Message").closest("[inert]")).not.toBeNull();
    expect(buttonNamed("Undo").getAttribute("aria-disabled")).toBe("true");
    press("z", { ctrlKey: true });
    click(buttonNamed("Undo"));
    click(buttonNamed("Redo"));
    await wait(1);
    expect(api.names().filter((name) => !name.startsWith("GET"))).toEqual(["POST done"]);

    answer.resolve(running);
    await wait(1);
    await wait(1);
    expect(pageText()).toContain("Running");
  });

  it("shows the people as soon as somebody else is done", async () => {
    const { store } = await edit();
    store({ isEditing: false, passed: [] });
    await wait(time.THIRTY_SECONDS);

    expect(notes()).toEqual([]);
    expect(pageText()).toContain("Running");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says that somebody else was done before a change was saved", async () => {
    const { store } = await edit(editing, {
      answers: { "PUT steps": () => refusal(errors.SEQUENCE_STARTED, httpStatus.CONFLICT) },
    });
    store({ isEditing: false, passed: [] });
    act(() => card("Email").focus());
    press("Delete");
    await wait(time.ONE_SECOND);

    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Somebody else is done editing.");
    expect(document.querySelectorAll("[data-people]")).not.toHaveLength(0);
  });

  it("shows a member the steps without anything to press", async () => {
    await edit(editing, { organization: { viewerRole: "member" } });

    expect(notes()).toEqual([WAITS]);
    expect(pageText()).toContain("Editing");
    expect(spokenSteps()).toContain("Not accepted after 7 days: Withdraw invitation");
    expect(document.querySelectorAll("[data-people], [data-place], [data-step]")).toHaveLength(0);
    expect(pageText()).not.toContain("Done");
  });

  it("doesn't ask to start it after a login that somebody else's edit came between", async () => {
    await edit(editing, {
      answers: { "POST confirm": () => null },
      search: `campaign=${FIRST.id}&account_id=acc_1&state=s_1`,
    });
    await wait(1);

    expect(notes()).toEqual([WAITS]);
    expect(dialogText()).toBeNull();
  });
});

describe("going on from other accounts", () => {
  const { steps } = insertStep([], { index: 0, line: ROOT_LINE }, "connect");
  const paused = sequenceFixture({
    newLeads: 2,
    sender: SENDER,
    status: "paused",
    steps,
    version: 4,
  });
  const ANOTHER = "0d9f4f64-5f0c-4b07-9a63-6f0c7f0f6a52";

  async function resume({ answers = {}, ...options }: OpenOptions = {}) {
    let stored = paused;
    const api = await open({
      answers: {
        "GET sending": () => sendingWith({ name: "Grace Hopper" }),
        "GET sequence": () => stored,
        "POST start": () => {
          stored = {
            ...stored,
            sender: { id: ANOTHER, name: "Grace Hopper" },
            status: "running",
          };
          return stored;
        },
        ...answers,
      },
      sequence: paused,
      ...options,
    });
    click(buttonNamed("Resume"));
    await wait(1);
    await wait(1);

    return api;
  }

  it("asks another admin first, and sends from their accounts then", async () => {
    const api = await resume({ userId: ANOTHER });
    expect(dialogText()).toBe(
      "Ready to start?LinkedInDaily limit10 invitationsSent fromGrace HopperCancelStart",
    );
    expect(api.names()).not.toContain("PUT status");

    click(buttonNamed("Start"));
    await wait(1);
    await wait(1);

    expect(bodiesOf(api, "POST start")).toEqual([
      { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, version: 4 },
    ]);
    expect(dialogText()).toBeNull();
    expect(pageText()).toContain("Running");
  });

  it("stays paused with Cancel", async () => {
    const api = await resume({ userId: ANOTHER });
    click(buttonNamed("Cancel"));
    await wait(time.ONE_SECOND);

    expect(dialogText()).toBeNull();
    expect(notes()).toEqual(["Paused."]);
    expect(api.names()).not.toContain("POST start");
  });

  it.each([errors.SEQUENCE_ACCOUNTS_NEEDED, errors.SEQUENCE_OTHER_SENDER])(
    "shows the accounts when Resume answers %s",
    async (code) => {
      await resume({
        answers: {
          "GET sending": () => sendingWith({ name: null, state: "not_connected" }),
          "PUT status": () => refusal(code, httpStatus.CONFLICT),
        },
      });

      expect(toast.error).not.toHaveBeenCalled();
      expect(dialogText()).toContain("Sent fromNot connectedConnect");
      expect(buttonNamed("Start").disabled).toBe(true);
    },
  );

  it("is over when somebody else went on meanwhile", async () => {
    let stored = paused;
    await resume({
      answers: {
        "GET sequence": () => stored,
        "POST start": () => {
          stored = { ...paused, status: "running" };
          return refusal(errors.SEQUENCE_STARTED, httpStatus.CONFLICT);
        },
      },
      userId: ANOTHER,
    });
    click(buttonNamed("Start"));
    await wait(1);
    await wait(1);

    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Somebody else started it already.");
    expect(dialogText()).toBeNull();
    expect(pageText()).toContain("Running");
  });

  const signedOut: OpenOptions = {
    answers: {
      "GET sending": () => sendingWith({ name: null, state: "signed_out" }),
      "POST connections": () => ({ link: "https://auth.unipile.test/start" }),
    },
  };

  async function leaveToSignIn(): Promise<void> {
    click(buttonNamed("Sign in again"));
    await wait(1);
    unmountAll();
  }

  async function comeBack(status: SequenceDto["status"]): Promise<void> {
    const back = `campaign=${FIRST.id}&account_id=acc_1&state=s_1`;
    window.history.replaceState(null, "", `/acme/settings/sequence?${back}`);
    await open({
      answers: { "GET sending": () => sendingWith(), "POST confirm": () => null },
      search: back,
      sequence: { ...paused, status },
    });
    await wait(1);
  }

  it.each([
    { isAsked: true, status: "paused" },
    { isAsked: false, status: "running" },
  ] as const)(
    "asks after a login that began there when it is $status: $isAsked",
    async ({ isAsked, status }) => {
      const assign = vi.spyOn(window.location, "assign").mockReturnValue();
      await resume({ ...signedOut, userId: ANOTHER });
      await leaveToSignIn();
      expect(assign).toHaveBeenCalledOnce();

      await comeBack(status);

      expect(dialogText()?.startsWith("Ready to start?") ?? false).toBe(isAsked);
    },
  );

  it("stays paused after a login from the note, whatever was asked before", async () => {
    vi.spyOn(window.location, "assign").mockReturnValue();
    await resume({ ...signedOut, userId: ANOTHER });
    await leaveToSignIn();
    await open({ ...signedOut, sequence: { ...paused, signedOut: ["linkedin"] } });
    await wait(1);
    await leaveToSignIn();

    await comeBack("paused");

    expect(notes()).toEqual(["Paused."]);
    expect(dialogText()).toBeNull();
  });
});

describe("without the feature", () => {
  it("doesn't exist", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);

    await expect(open({ answers: { "GET sequences": () => ({ status: "off" }) } })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
  });

  it("can be asked for again when nobody knows", async () => {
    let isDown = true;
    await open({
      answers: {
        "GET sequences": () =>
          isDown
            ? refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST)
            : { campaigns: [], status: "on" },
      },
    });
    expect(pageText()).toContain("We couldn't load this page.");
    isDown = false;

    click(buttonNamed("Try again"));
    await wait(1);
    await wait(1);

    expect(heading()).toBe(PICK);
  });
});
