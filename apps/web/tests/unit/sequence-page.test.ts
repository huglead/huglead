// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  CampaignDto,
  OrganizationDto,
  SequenceDto,
  SequenceSummaryDto,
} from "@huglead/shared/dtos";
import { templateSteps } from "@huglead/shared/sequence";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SequencePage } from "../../src/components/organizations/sequence/SequencePage";
import { buttonNamed, chooseRadio, click, radioNamed, unmountAll, wait } from "../support/dom";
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

const { address, notFound, toast } = vi.hoisted(() => ({
  address: { search: "" },
  notFound: vi.fn<() => never>(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  toast: { error: vi.fn<(text: string) => void>() },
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
    expect(spokenSteps()).toEqual([
      "Email, Right away",
      "Not replied after 3 days: Follow-up",
      "Not replied after 5 days: Follow-up",
    ]);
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
    expect(spokenSteps()[0]).toBe("Connect, Right away");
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

    expect(spokenSteps()).toHaveLength(6);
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
