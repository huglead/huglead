// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  LeadInSequenceDto,
  PeopleGroupDto,
  SequenceDto,
  SequencePeopleGroup,
} from "@huglead/shared/dtos";
import { insertStep, ROOT_LINE } from "@huglead/shared/sequence";
import { LeadSequenceBodySchema } from "@huglead/shared/validators";
import { act, type MouseEvent, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SequencePage } from "../../src/components/organizations/sequence/SequencePage";
import { buttonNamed, click, press, unmountAll, wait } from "../support/dom";
import { refusal, type Answer } from "../support/product-api";
import { campaignOf, productFixture } from "../support/product-fixture";
import {
  leadInSequenceFixture,
  NOBODY,
  NOWHERE,
  personFixture,
  sequenceFixture,
} from "../support/sequence-fixture";
import { openSettingsPage } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.com",
  },
}));

interface NavigatingLinkProps {
  children: ReactNode;
  className: string;
  href: string;
  onNavigate?: (event: Pick<Event, "preventDefault">) => void;
}

type Notify = (text: string, options?: { action: { onClick: () => void } }) => number;

const { toast } = vi.hoisted(() => ({
  toast: { dismiss: vi.fn(), error: vi.fn<Notify>(), success: vi.fn<Notify>() },
}));

vi.mock("sonner", () => ({ toast }));

vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (onChange: () => void) => {
    window.addEventListener("popstate", onChange);
    return () => window.removeEventListener("popstate", onChange);
  };

  return {
    notFound: vi.fn(),
    usePathname: () => "/acme/settings/sequence",
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () =>
      new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
  };
});

vi.mock("next/link", async () => {
  const { createElement } = await import("react");

  return {
    default: ({ children, className, href, onNavigate }: NavigatingLinkProps) =>
      createElement(
        "a",
        {
          className,
          href,
          onClick: (event: MouseEvent) => {
            event.preventDefault();
            onNavigate?.({ preventDefault: () => undefined });
          },
        },
        children,
      ),
  };
});

const PRODUCT = productFixture({ name: "Studios", onboardingStep: null, status: "ready" });
const CAMPAIGN = campaignOf(PRODUCT);
const PAGE = "/acme/settings/sequence";
const NOW = new Date(2026, 11, 30, 10).getTime();
const EMIL = personFixture();
const { id: inviteId, steps } = insertStep([], { index: 0, line: ROOT_LINE }, "connect");

const running = sequenceFixture({
  people: { ...NOWHERE, all: 4, ends: { [inviteId]: 1 }, steps: { [inviteId]: 3 } },
  status: "running",
  steps,
});

const emil = leadInSequenceFixture({
  events: [
    {
      at: new Date(NOW - time.ONE_DAY).toISOString(),
      id: "visit",
      kind: "done",
      subject: "Double bookings",
      text: "Hi Emil,\nWorth a look?",
      type: "email",
    },
  ],
  lead: EMIL,
  stepId: inviteId,
  turn: { at: new Date(NOW + 2 * time.ONE_DAY).toISOString(), isAsked: true, type: "connect" },
  way: [inviteId],
});

function groupOf(
  group: SequencePeopleGroup,
  names: readonly string[],
  { at = null, count = names.length }: { at?: number | null; count?: number } = {},
): PeopleGroupDto {
  return {
    count,
    group,
    people: names.map((name, index) => ({
      ...personFixture({ id: index === 0 ? EMIL.id : `${group}-${name}`, name }),
      at: at === null ? null : new Date(at).toISOString(),
    })),
  };
}

async function settle(): Promise<void> {
  await wait(1);
  await wait(1);
  await wait(1);
}

async function open(
  answers: Readonly<Record<string, Answer>>,
  { lead, sequence = () => running }: { lead?: string; sequence?: () => SequenceDto } = {},
) {
  window.history.replaceState(
    null,
    "",
    lead === undefined ? PAGE : `${PAGE}?campaign=${CAMPAIGN.id}&lead=${lead}`,
  );
  const api = await openSettingsPage(SequencePage, PRODUCT, {
    answers: {
      "GET sequence": () => Promise.resolve(sequence()),
      "GET sequences": () =>
        Promise.resolve({
          campaigns: [
            {
              campaignId: CAMPAIGN.id,
              channels: ["linkedin"],
              numbers: NOBODY,
              signedOut: [],
              status: "running",
              unavailable: [],
            },
          ],
          status: "on",
        }),
      ...answers,
    },
  });
  await settle();

  return api;
}

function panel(): HTMLElement | null {
  return document.querySelector("aside");
}

function rows(): string[] {
  return [...(panel()?.querySelectorAll("li") ?? [])].map(({ textContent }) => textContent);
}

function headings(): string[] {
  return [...(panel()?.querySelectorAll("h3") ?? [])].map(({ textContent }) => textContent);
}

/** The browser tells Next about `pushState` and `replaceState`, which the mock has to hear too. */
function hearAddressChanges(): void {
  for (const method of ["pushState", "replaceState"] as const) {
    const change = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((...to) => {
      change(...to);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: Object.assign(new EventTarget(), { ready: Promise.resolve() }),
  });
  hearAddressChanges();
});

afterEach(() => {
  unmountAll();
  Reflect.deleteProperty(document, "fonts");
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("the people on a card", () => {
  it("are listed by what they wait for, and the rest comes with Load more", async () => {
    const api = await open({
      "GET people": (_body, search) => {
        const page = search.get("page");

        return Promise.resolve({
          groups:
            page === "1"
              ? [
                  groupOf("next", ["Ada", "Ben"], { at: NOW + 20 * time.ONE_SECOND, count: 3 }),
                  groupOf("waiting", ["Cleo"], { at: NOW + 3 * time.ONE_DAY }),
                ]
              : [groupOf("next", ["Ada", "Dora"], { at: NOW + time.ONE_HOUR, count: 3 })],
        });
      },
    });
    click(buttonNamed("Connect, 3 on this step"));
    await settle();

    expect(panel()?.getAttribute("aria-label")).toBe("Connect");
    expect(headings()).toEqual(["Up next 3", "Waiting for an answer 1"]);
    expect(rows()).toEqual([
      "ADAdaKingsway DentalIn 20 seconds",
      "BEBenKingsway DentalIn 20 seconds",
      "CLCleoKingsway Dental3 days left",
    ]);

    await wait(5 * time.ONE_SECOND);
    expect(rows()[0]).toContain("In 15 seconds");

    click(buttonNamed("Load more"));
    await settle();
    expect(rows()).toHaveLength(4);
    expect(() => buttonNamed("Load more")).toThrow();
    expect(api.names().filter((name) => name === "GET people").length).toBeGreaterThan(1);
  });

  it("say when nobody is there, and load again when they couldn't be loaded", async () => {
    let isDown = true;
    await open({
      "GET people": () =>
        Promise.resolve(
          isDown ? refusal(errors.NOT_FOUND, httpStatus.BAD_REQUEST) : { groups: [] },
        ),
    });
    click(buttonNamed("New lead, everybody who came in"));
    await wait(time.ONE_MINUTE);
    expect(panel()?.textContent).toContain("We couldn't load these people.");

    isDown = false;
    click(buttonNamed("Try again"));
    await settle();
    expect(panel()?.textContent).toContain("Nobody is here now");

    click(buttonNamed("Close"));
    expect(panel()).toBeNull();
  });

  it("show what is in the way instead of the time", async () => {
    await open(
      {
        "GET people": () =>
          Promise.resolve({
            groups: [
              groupOf("next", ["Ada"], { at: NOW + time.ONE_DAY }),
              groupOf("waiting", ["Cleo"], { at: NOW + time.ONE_DAY }),
            ],
          }),
      },
      { sequence: () => ({ ...running, status: "paused" }) },
    );
    click(buttonNamed("Connect, 3 on this step"));
    await settle();

    expect(rows().map((row) => row.replace(/^.*Dental/u, ""))).toEqual(["Paused", "1 day left"]);
  });
});

describe("the page while it is open", () => {
  it("asks for the counts again every 15 seconds, and a dot goes where somebody moved", async () => {
    let now = running;
    await open({}, { sequence: () => now });
    const moved = () =>
      [...document.querySelectorAll("[data-moved]")].map((dot) => dot.getAttribute("data-moved"));
    expect(moved()).toEqual([]);

    now = {
      ...running,
      people: { ...running.people, ends: { [inviteId]: 2 }, steps: { [inviteId]: 2 } },
    };
    await wait(15 * time.ONE_SECOND);
    await settle();

    expect(buttonNamed("Connect, 2 on this step")).toBeDefined();
    expect(moved()).toEqual([`${inviteId}/0`]);
  });
});

describe("a lead of the sequence", () => {
  const leadAnswers = (lead: LeadInSequenceDto = emil): Record<string, Answer> => ({
    [`GET ${EMIL.id}`]: () => Promise.resolve(lead),
    "GET people": () =>
      Promise.resolve({ groups: [groupOf("waiting", [EMIL.name], { at: NOW + time.ONE_DAY })] }),
  });

  it("opens from the list with their history, in the address, and goes back to the list", async () => {
    await open(leadAnswers());
    click(buttonNamed("Connect, 3 on this step"));
    await settle();
    const link = panel()?.querySelector("a");
    expect(link?.getAttribute("href")).toBe(`${PAGE}?campaign=${CAMPAIGN.id}&lead=${EMIL.id}`);

    act(() => link?.click());
    await settle();
    expect(window.location.search).toBe(`?campaign=${CAMPAIGN.id}&lead=${EMIL.id}`);
    expect(panel()?.getAttribute("aria-label")).toBe(EMIL.name);
    expect(rows()).toEqual([
      "New leadDec 19",
      "Sent an emailDec 29Double bookingsHi Emil,\nWorth a look?",
      "Waiting for an answer2 days left",
    ]);
    expect(document.querySelectorAll("[data-lead-here]")).toHaveLength(1);

    click(buttonNamed("Back to the list"));
    await settle();
    expect(window.location.search).not.toContain("lead=");
    expect(headings()).toEqual(["Waiting for an answer 1"]);
  });

  it("opens by its address, and Escape goes to the list and then to the canvas", async () => {
    await open(leadAnswers(), { lead: EMIL.id });
    expect(panel()?.getAttribute("aria-label")).toBe(EMIL.name);

    press("Escape");
    await settle();
    expect(window.location.search).toBe(`?campaign=${CAMPAIGN.id}`);
    expect(panel()?.getAttribute("aria-label")).toBe("Connect");

    press("Escape");
    await settle();
    expect(panel()).toBeNull();
  });

  it("is only the canvas when they aren't in the sequence", async () => {
    await open(
      { "GET gone": () => Promise.resolve(refusal(errors.NOT_FOUND, httpStatus.NOT_FOUND)) },
      { lead: "gone" },
    );

    expect(panel()).toBeNull();
    expect(buttonNamed("Connect, 3 on this step")).toBeDefined();
  });

  it("opens the post that made them a lead", async () => {
    const text = "We booked two people at 9 again.";
    await open(
      leadAnswers({
        ...emil,
        signal: {
          id: "b5cf0a9a-8a8a-4b9d-8f7a-4a5d2b1c0e9f",
          kind: "complaining",
          postedAt: emil.enteredAt,
          source: "linkedin",
          text,
          url: "https://www.linkedin.com/feed/update/1",
          whyNow: null,
        },
      }),
      { lead: EMIL.id },
    );
    expect(panel()?.textContent).not.toContain(text);

    click(buttonNamed("Complained on LinkedIn"));
    expect(panel()?.textContent).toContain(text);
    expect(panel()?.querySelector("a")?.getAttribute("href")).toBe(
      "https://www.linkedin.com/feed/update/1",
    );
  });

  it("is stopped with a press, and brought back with Undo", async () => {
    let shown = emil;
    const api = await open(
      {
        ...leadAnswers(),
        [`GET ${EMIL.id}`]: () => Promise.resolve(shown),
        "PUT sequence": (body) => {
          const { isStopped } = LeadSequenceBodySchema.parse(body);
          shown = isStopped ? { ...emil, outcome: "stopped", turn: null } : emil;
          return Promise.resolve(shown);
        },
      },
      { lead: EMIL.id },
    );

    click(buttonNamed("Stop for this lead"));
    await settle();
    expect(() => buttonNamed("Stop for this lead")).toThrow();
    expect(panel()?.querySelector("header")?.textContent).toContain("Stopped");
    const [text, options] = toast.success.mock.lastCall ?? [];
    expect(text).toBe("Stopped for Emil");
    expect(options).toMatchObject({ duration: 8 * time.ONE_SECOND });

    act(() => options?.action.onClick());
    await settle();
    expect(buttonNamed("Stop for this lead")).toBeDefined();
    expect(api.calls.filter(({ name }) => name === "PUT sequence").map(({ body }) => body)).toEqual(
      [{ isStopped: true }, { isStopped: false }],
    );
  });

  it("says when it can't be stopped", async () => {
    await open(
      {
        ...leadAnswers(),
        "PUT sequence": () =>
          Promise.resolve(refusal(errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_REQUEST)),
      },
      { lead: EMIL.id },
    );
    click(buttonNamed("Stop for this lead"));
    await settle();

    expect(toast.error).toHaveBeenCalledExactlyOnceWith("That didn't work. Try again.");
    expect(buttonNamed("Stop for this lead").disabled).toBe(false);
  });
});
