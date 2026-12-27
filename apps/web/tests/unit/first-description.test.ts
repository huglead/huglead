// @vitest-environment happy-dom
import { httpStatus, time } from "@huglead/shared/constants";
import { ProductSchema, type ProductDto } from "@huglead/shared/dtos";
import { UpdateProductBodySchema } from "@huglead/shared/validators";
import { act } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyProfilePage } from "../../src/components/organizations/profile/CompanyProfilePage";
import { finishSaves, hasUnsavedChanges, unsavedChangesStore } from "../../src/lib/unsaved-changes";
import {
  buttonNamed,
  clickWithMouse,
  leaveField,
  leaveWindow,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import { storeChanges } from "../support/product-api";
import { productFixture } from "../support/product-fixture";
import { openSettingsPage } from "../support/settings-page";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const UNDESCRIBED = productFixture({
  name: "Acme",
  onboardingStep: null,
  website: "https://www.acme.example",
});

const READY: ProductDto = {
  ...UNDESCRIBED,
  description: "Reminds late payers.",
  industry: "Software",
  keyFeatures: ["Reminders"],
  status: "ready",
};

const DRAFT = {
  description: "Reminds late payers for small studios.",
  industry: "Design",
  keyFeatures: ["Automatic reminders"],
  socialProof: ["500 studios"],
};

const MINE = "Reminds late";
const THEIRS = "Reminds late payers in Spain.";
const FAILED = "Couldn't save your changes";
const KEPT = "Fields changed meanwhile stay as they are.";
const OVERTAKEN = "Another description was saved";
const LONG = time.ONE_MINUTE;
const SLOW_MS = 300;
const START = "Start finding leads";
const SAVE_MINE = "Save mine";
const WRITE = "Write it from my website";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// The whole page, on an api that builds the profile once a paying organization describes itself.
async function openProfile(product = UNDESCRIBED, isLapsed = false) {
  // An answer that is lost comes after the save, a failure in its place.
  const net = { failures: 0, lostAnswers: 0, readMs: 0, saveMs: 0, writeMs: 0 };
  let { status } = product;
  let builds = 0;

  const api = await openSettingsPage(CompanyProfilePage, product, {
    answers: {
      "GET product": async () => {
        await sleep(net.readMs);
        return { ...api.stored(), status };
      },
      "PATCH product": async (body, search) => {
        await sleep(net.saveMs);

        if (status === "building") {
          return Response.json({ success: false }, { status: httpStatus.CONFLICT });
        }

        if (net.failures > 0 && "description" in Object(body)) {
          net.failures -= 1;
          return undefined;
        }

        const next = ProductSchema.parse(await storeChanges(body, search, api.stored()));

        if (status === "needs_description" && next.description !== null && !isLapsed) {
          status = "building";
          builds += 1;
        }

        if (net.lostAnswers > 0) {
          net.lostAnswers -= 1;
          api.editElsewhere({ description: next.description });
          return undefined;
        }

        return { ...next, status };
      },
      "POST profile-draft": async () => {
        await sleep(net.writeMs);
        return { draft: { ...DRAFT, fromWebsite: true }, status: "written" };
      },
    },
    organization: { accessState: isLapsed ? "restricted" : "normal" },
  });

  return {
    builds: () => builds,
    // Every description that was sent, also in vain.
    descriptions: () =>
      api
        .saves()
        .map((saved) => UpdateProductBodySchema.parse(saved).description)
        .filter((sent) => sent !== undefined),
    net,
    setStatus: (next: ProductDto["status"]) => {
      status = next;
    },
    // The page hears of it with its next poll.
    storeElsewhere: (description: string | null, next: ProductDto["status"]) => {
      api.editElsewhere({ description });
      status = next;
    },
    stored: () => api.stored()?.description,
  };
}

type Profile = Awaited<ReturnType<typeof openProfile>>;

function field(id = "company-description"): HTMLInputElement | HTMLTextAreaElement {
  const found = document.getElementById(id);

  if (found instanceof HTMLInputElement || found instanceof HTMLTextAreaElement) {
    return found;
  }

  throw new Error(`No field "${id}"`);
}

async function press(name: string): Promise<void> {
  await clickWithMouse(buttonNamed(name));
  // Every request takes a timer of its own.
  await wait(1);
}

function pageText(): string {
  return document.body.textContent;
}

function isUnsaved(): boolean {
  return hasUnsavedChanges(unsavedChangesStore.getState());
}

function expectToldAboutLoss(): void {
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("Company profile"),
    expect.anything(),
  );
}

async function turnTab(visibility: DocumentVisibilityState): Promise<void> {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibility);
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  await wait(0);
}

async function failToStart(isLapsed = false): Promise<Profile> {
  const profile = await openProfile(UNDESCRIBED, isLapsed);
  typeInto(field(), MINE);
  profile.net.failures = 1;
  await press(isLapsed ? "Save description" : START);
  expect(profile.descriptions()).toEqual([MINE]);
  expect(pageText()).toContain(FAILED);

  return profile;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  unmountAll();
  // The next test waits for its turn behind a save that is still on its way.
  await wait(LONG);
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// It starts the paid build, so the press that failed is not a yes to a later try.
describe("a first description whose button failed", () => {
  it.each<[string, () => Promise<unknown>]>([
    ["waiting", () => wait(LONG)],
    [
      "entering and leaving the field",
      async () => {
        await clickWithMouse(field());
        await leaveField();
      },
    ],
    [
      "going to another tab and back",
      async () => {
        await turnTab("hidden");
        await turnTab("visible");
      },
    ],
    [
      "going to another window and back",
      async () => {
        await clickWithMouse(field());
        await leaveWindow();
        window.dispatchEvent(new Event("focus"));
      },
    ],
    [
      "saving another field",
      async () => {
        typeInto(field("company-name"), "Acme Next");
        await leaveField();
      },
    ],
    ["following a link, which finishes every save", async () => void finishSaves()],
    ["leaving the page", async () => unmountAll()],
    ["asking the website", () => press(WRITE)],
    [
      "asking the website, and Undo",
      async () => {
        await press(WRITE);
        await wait(0);
        await press("Undo");
      },
    ],
  ])("is not sent by %s", async (_way, happen) => {
    const { builds, descriptions, stored } = await failToStart();

    await happen();
    await wait(LONG);

    expect(descriptions()).toEqual([MINE]);
    expect(builds()).toBe(0);
    expect(stored()).toBeNull();
  });

  it("keeps the text and the reason, and goes out once with the next press", async () => {
    const { builds, stored } = await failToStart();
    await clickWithMouse(field());
    await leaveField();

    expect(field().value).toBe(MINE);
    expect(pageText()).toContain(FAILED);
    expect(() => buttonNamed("Try again"), "the button below is there for that").toThrow();
    expect(isUnsaved()).toBe(true);

    await press(START);
    await wait(LONG);
    expect(stored()).toBe(MINE);
    expect(builds()).toBe(1);
  });

  it("is not sent without the button while no plan is active either", async () => {
    const { descriptions, stored } = await failToStart(true);
    await clickWithMouse(field());
    await leaveField();
    await wait(LONG);
    expect(descriptions()).toEqual([MINE]);

    await press("Save description");
    expect(stored()).toBe(MINE);
    expect(isUnsaved()).toBe(false);
  });

  it("makes way for what the website gives, which waits for the button too", async () => {
    const { builds, stored } = await failToStart();

    await press(WRITE);
    await wait(LONG);
    expect(field().value).toBe(DRAFT.description);
    expect(pageText()).not.toContain(FAILED);

    await press("Undo");
    await wait(LONG);
    expect(field().value).toBe(MINE);
    expect(stored()).toBeNull();

    await press(START);
    expect(stored()).toBe(MINE);
    expect(builds()).toBe(1);
  });

  it("is gone without a trace with Undo when the website gave it", async () => {
    const { net } = await openProfile();
    await press(WRITE);
    await wait(LONG);
    net.failures = 1;
    await press(START);
    expect(pageText()).toContain(FAILED);

    await press("Undo");
    await wait(LONG);

    expect(field().value).toBe("");
    expect(buttonNamed(START).getAttribute("aria-disabled")).toBe("true");
    expect(isUnsaved()).toBe(false);
  });

  it("is told about somebody else's instead of the failure", async () => {
    const { storeElsewhere } = await failToStart();

    storeElsewhere(THEIRS, "ready");
    await wait(LONG);

    expect(field().value).toBe(MINE);
    expect(pageText()).toContain(OVERTAKEN);
    expect(pageText()).not.toContain(FAILED);
  });

  it("is said to be lost when the page is left before anybody could ask", async () => {
    await failToStart();

    unmountAll();
    await wait(LONG);

    expectToldAboutLoss();
  });
});

// The api refuses every save then.
describe("a description that is sent while the profile is being written", () => {
  const BUILDING = "Your description isn't saved yet. Huglead is writing your profile";
  const REFUSED = "Your changes are still here";

  it("goes out by itself after the build that the user started", async () => {
    const profile = await openProfile();
    typeInto(field(), MINE);
    profile.net.saveMs = SLOW_MS;
    await press(START);
    typeInto(field(), `${MINE} payers`);
    await press(START);
    await wait(LONG);
    expect(profile.descriptions()).toEqual([MINE, `${MINE} payers`]);
    expect(profile.stored()).toBe(MINE);
    expect(pageText()).toContain(BUILDING);

    profile.setStatus("ready");
    await wait(LONG);

    expect(profile.stored()).toBe(`${MINE} payers`);
    expect(isUnsaved()).toBe(false);
  });

  it("says why it waits once the page has heard of the build", async () => {
    const profile = await openProfile(READY);
    typeInto(field(), MINE);
    profile.setStatus("building");
    await leaveField();
    await wait(1);
    expect(pageText()).toContain(REFUSED);

    await wait(LONG);

    expect(field().value).toBe(MINE);
    expect(pageText()).toContain(BUILDING);
    expect(pageText()).not.toContain(REFUSED);
  });
});

// Undo puts it back, and from then on it is the user's own again.
describe("a first description that was typed before the website was asked", () => {
  it.each<[string, (profile: Profile) => Promise<void>]>([
    [
      "the button failed",
      async ({ net }) => {
        net.failures = 1;
        await press(START);
        await press("Undo");
      },
    ],
    [
      "the button is about to fail",
      async ({ net }) => {
        net.failures = 1;
        net.saveMs = SLOW_MS;
        await press(START);
        await press("Undo");
        await wait(SLOW_MS);
      },
    ],
    [
      "the button is about to start the build",
      async ({ net }) => {
        net.saveMs = SLOW_MS;
        await press(START);
        await press("Undo");
        await wait(SLOW_MS);
      },
    ],
  ])("is not lost to somebody else's when %s before Undo", async (_case, undo) => {
    const profile = await openProfile();
    typeInto(field(), MINE);
    await press(WRITE);
    await wait(LONG);
    expect(field().value).toBe(DRAFT.description);
    await undo(profile);
    expect(field().value).toBe(MINE);

    profile.storeElsewhere(THEIRS, "ready");
    await wait(LONG);

    expect(field().value).toBe(MINE);
    expect(pageText()).toContain(OVERTAKEN);
    expect(isUnsaved()).toBe(true);
    expect(profile.stored()).toBe(THEIRS);
  });
});

// The build runs on the written text then, and Undo comes too late to stop it.
describe("Undo while the written description is on its way", () => {
  async function undoTooLate(typed: string): Promise<Profile> {
    const profile = await openProfile();
    typeInto(field(), typed);
    await press(WRITE);
    await wait(LONG);
    profile.net.saveMs = SLOW_MS;
    await press(START);
    await press("Undo");
    await wait(SLOW_MS);
    expect(profile.builds()).toBe(1);

    return profile;
  }

  it("does not empty the stored one after the build when nothing was typed before", async () => {
    const profile = await undoTooLate("");

    profile.setStatus("ready");
    await wait(LONG);
    await leaveField();
    unmountAll();
    await wait(LONG);

    expect(profile.descriptions()).toEqual([DRAFT.description]);
    expect(profile.stored()).toBe(DRAFT.description);
  });

  it("keeps the text from before when it can't be saved after the build", async () => {
    const profile = await undoTooLate(MINE);
    profile.net.failures = 1;
    profile.setStatus("ready");
    await wait(LONG);
    expect(pageText()).toContain(FAILED);

    profile.storeElsewhere(THEIRS, "ready");
    await wait(LONG);

    expect(field().value).toBe(MINE);
    expect(isUnsaved()).toBe(true);
  });
});

describe("a description whose answer was lost after it was stored", () => {
  it("is not taken for somebody else's when the user goes on and presses again", async () => {
    const { net, stored } = await openProfile(UNDESCRIBED, true);
    typeInto(field(), MINE);
    net.lostAnswers = 1;
    await press("Save description");
    expect(pageText()).toContain(FAILED);
    expect(stored()).toBe(MINE);

    typeInto(field(), `${MINE} payers`);
    await press("Save description");

    expect(stored()).toBe(`${MINE} payers`);
    expect(isUnsaved()).toBe(false);
  });
});

describe("somebody else's first description, which the page has not heard of", () => {
  async function expectTheirsToStay(profile: Profile, shown: string): Promise<void> {
    await wait(LONG);
    await leaveField();
    await wait(LONG);

    expect(profile.stored()).toBe(THEIRS);
    expect(field().value, "nor is mine lost").toBe(shown);
    expect(pageText()).toContain(`${OVERTAKEN} while you were writing`);
    expect(pageText()).toContain(THEIRS);
    expect(isUnsaved()).toBe(true);

    await press(SAVE_MINE);
    await wait(LONG);
    expect(profile.stored()).toBe(shown);
    expect(isUnsaved()).toBe(false);
  }

  it.each<[ProductDto["status"]]>([["needs_description"], ["ready"]])(
    "is not replaced by the button, but only by Save mine (then %s)",
    async (status) => {
      const profile = await openProfile();
      typeInto(field(), MINE);
      profile.storeElsewhere(THEIRS, status);

      await press(START);
      expect(profile.descriptions()).toEqual([]);
      profile.storeElsewhere(THEIRS, "ready");

      await expectTheirsToStay(profile, MINE);
    },
  );

  it.each<[ProductDto["status"]]>([["needs_description"], ["building"], ["ready"]])(
    "is not replaced by a written one that the user types on while it is sent (then %s)",
    async (status) => {
      const profile = await openProfile();
      await press(WRITE);
      await wait(LONG);
      profile.net.readMs = SLOW_MS;
      profile.storeElsewhere(THEIRS, status);

      await press(START);
      typeInto(field(), `${DRAFT.description} More`);
      await wait(SLOW_MS);
      profile.net.readMs = 0;
      expect(buttonNamed(SAVE_MINE)).toBeDefined();
      expect(profile.stored()).toBe(THEIRS);
      profile.storeElsewhere(THEIRS, "ready");

      await expectTheirsToStay(profile, `${DRAFT.description} More`);
    },
  );

  it("is not replaced by a second press that came before the answer to the first", async () => {
    const profile = await openProfile();
    typeInto(field(), MINE);
    profile.net.readMs = SLOW_MS;
    profile.storeElsewhere(THEIRS, "ready");

    await press(START);
    typeInto(field(), `${MINE} payers`);
    await press(START);
    await wait(SLOW_MS);
    profile.net.readMs = 0;

    await expectTheirsToStay(profile, `${MINE} payers`);
  });

  it("is not replaced once the page is left, and the user is told about their own", async () => {
    const profile = await openProfile();
    typeInto(field(), MINE);
    profile.net.readMs = SLOW_MS;
    profile.storeElsewhere(THEIRS, "ready");

    await press(START);
    unmountAll();
    await wait(LONG);

    expect(profile.stored()).toBe(THEIRS);
    expectToldAboutLoss();
  });

  it("is not replaced by leaving the field after Save mine failed", async () => {
    const profile = await openProfile();
    typeInto(field(), MINE);
    profile.storeElsewhere(THEIRS, "ready");
    await wait(LONG);
    profile.net.failures = 1;

    await press(SAVE_MINE);
    expect(pageText()).toContain(FAILED);

    await expectTheirsToStay(profile, MINE);
  });
});

describe("a text whose save fails while the website is asked", () => {
  it("is the user's own again with Undo, and not lost to what the page has not heard of", async () => {
    const profile = await openProfile(READY);
    typeInto(field(), MINE);
    profile.net.failures = 1;
    profile.net.saveMs = SLOW_MS;
    await press(WRITE);
    await press("Undo");
    await wait(SLOW_MS);
    expect(pageText()).toContain(FAILED);

    profile.storeElsewhere(THEIRS, "ready");
    await press("Try again");
    await wait(SLOW_MS);

    expect(field().value).toBe(MINE);
    expect(profile.stored()).toBe(MINE);
  });
});

// Only what changed after the click stays, and is said to have changed meanwhile.
describe("somebody else's description that was on the page when the website is asked", () => {
  it("makes way when the user had emptied the field, and Undo brings it back", async () => {
    const profile = await openProfile(READY);
    typeInto(field(), " ");
    await leaveField();
    profile.storeElsewhere(THEIRS, "ready");
    await wait(LONG);

    await press(WRITE);
    await wait(LONG);
    expect(field().value).toBe(DRAFT.description);
    expect(profile.stored()).toBe(DRAFT.description);
    expect(pageText()).not.toContain(KEPT);

    await press("Undo");
    await wait(LONG);
    expect(profile.stored()).toBe(THEIRS);
    expect(field().value).toBe(THEIRS);
  });

  it("stays next to the written one, which takes the place of what the user had typed", async () => {
    const profile = await openProfile();
    typeInto(field(), MINE);
    profile.storeElsewhere(THEIRS, "ready");
    await wait(LONG);
    expect(pageText()).toContain(OVERTAKEN);

    await press(WRITE);
    await wait(LONG);
    expect(field().value).toBe(DRAFT.description);
    expect(pageText()).not.toContain(KEPT);
    expect(pageText()).toContain(`${OVERTAKEN} while you were writing`);
    expect(profile.stored()).toBe(THEIRS);

    await press("Undo");
    await wait(LONG);
    expect(field().value).toBe(MINE);
    expect(pageText()).toContain(`${OVERTAKEN} while you were writing`);
    expect(profile.stored()).toBe(THEIRS);

    await press(WRITE);
    await wait(LONG);
    await press(SAVE_MINE);
    expect(profile.stored()).toBe(DRAFT.description);
  });

  // On a phone the click comes right after the tap, before the field counts as left.
  it("makes way when the user is still in the field, which does not show it yet", async () => {
    const profile = await openProfile(READY);
    typeInto(field(), MINE);
    await wait(LONG);
    profile.storeElsewhere(THEIRS, "ready");
    await wait(LONG);
    expect(field().value).toBe(MINE);

    act(() => buttonNamed(WRITE).click());
    await leaveField();
    await wait(LONG);

    expect(profile.stored()).toBe(DRAFT.description);
    expect(pageText()).not.toContain(KEPT);
  });

  it.each([
    ["an emptied field", READY, " "],
    ["a typed first description", UNDESCRIBED, MINE],
  ])("is followed by a newer one of theirs, which stays: %s", async (_case, product, typed) => {
    const newer = "Reminds late payers in Italy.";
    const profile = await openProfile(product);
    typeInto(field(), typed);
    await leaveField();
    profile.storeElsewhere(THEIRS, "ready");
    await wait(LONG);
    profile.net.writeMs = SLOW_MS;

    await press(WRITE);
    profile.storeElsewhere(newer, "ready");
    await wait(LONG);

    expect(profile.stored()).toBe(newer);
    expect(field().value).toBe(typed);
    expect(pageText()).toContain(KEPT);
  });
});
