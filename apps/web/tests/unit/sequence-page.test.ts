// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  CampaignDto,
  OrganizationDto,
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
  type SequenceStepSettings,
} from "@huglead/shared/sequence";
import { ChangeSequenceBodySchema } from "@huglead/shared/validators";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SequencePage } from "../../src/components/organizations/sequence/SequencePage";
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
import { NOBODY, sequenceFixture } from "../support/sequence-fixture";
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
  sequence?: SequenceDto | null;
  summary?: Partial<SequenceSummaryDto>;
}

async function open({
  answers = {},
  campaign = FIRST,
  organization,
  sequence = null,
  summary,
}: OpenOptions = {}) {
  address.search = `campaign=${campaign.id}`;
  const asked: Record<string, Answer> = {
    "GET sequence": () => sequence,
    "GET sequences": () => ({
      campaigns: [
        {
          campaignId: campaign.id,
          channels: [],
          numbers: NOBODY,
          status: sequence?.status ?? null,
          ...summary,
        },
      ],
      status: "on",
    }),
    ...answers,
  };
  const api = await openSettingsPage(SequencePage, PRODUCT, {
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

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve() },
  });
});

afterEach(() => {
  unmountAll();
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

  async function pick(name: string): Promise<void> {
    await wait(time.ONE_SECOND);
    const option = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
      ({ textContent }) => textContent.startsWith(name),
    );
    act(() => option?.click());
    await wait(time.ONE_SECOND);
  }

  function card(name: string): HTMLElement {
    const found = [
      ...document.querySelectorAll<HTMLElement>("[data-step] [aria-describedby]"),
    ].find(({ textContent }) => textContent.startsWith(name));

    if (found === undefined) {
      throw new Error(`No card "${name}"`);
    }

    return found;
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

  it("says that there is nothing to fix", async () => {
    await edit(templateSteps("emails"));
    click(buttonNamed("Check and start"));

    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Nothing to fix");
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
