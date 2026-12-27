// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import { ProductSchema, type OrganizationDto, type ProductDto } from "@huglead/shared/dtos";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyProfileForm } from "../../src/components/organizations/profile/CompanyProfileForm";
import { hasUnsavedChanges, unsavedChangesStore } from "../../src/lib/unsaved-changes";
import { ActiveOrganizationProvider } from "../../src/providers/ActiveOrganizationProvider";
import {
  buttonNamed,
  clickWithMouse,
  inputNamed,
  leaveField,
  mount,
  typeInto,
  unmountAll,
  wait,
} from "../support/dom";
import {
  createProductApi,
  ORGANIZATION_ID,
  storeChanges,
  useStoredProduct,
} from "../support/product-api";
import { productFixture } from "../support/product-fixture";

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

const PRODUCT = productFixture({
  description: "Reminds late payers.",
  industry: "Software",
  keyFeatures: ["Reminders"],
  name: "Acme",
  status: "ready",
  website: "https://www.acme.example",
});

const UNDESCRIBED = productFixture({ name: "Acme", website: "https://www.acme.example" });

const DRAFT = {
  description: "Reminds late payers for small studios.",
  industry: "Design",
  keyFeatures: ["Automatic reminders"],
  socialProof: ["500 studios"],
};

const FAILED = "Couldn't save your changes";
const LONG = time.ONE_HOUR;
const DESCRIPTION = "company-description";
const INDUSTRY = "company-industry";
const KEY_FEATURES = "company-key-features";
const NAME = "company-name";
const SOCIAL_PROOF = "company-social-proof";
const START = "Start finding leads";
const WRITE = "Write it from my website";
const SAVED_NOTE = "Written from acme.example and saved. Undo brings back what you had.";

type Answers = Parameters<typeof createProductApi>[1];

interface OpenOptions {
  answers?: Answers;
  isLapsed?: boolean;
  product?: ProductDto;
  saveMs?: number;
}

interface SettingsProps {
  isLapsed: boolean;
}

function Settings({ isLapsed }: Readonly<SettingsProps>) {
  const product = useStoredProduct();

  return product === null
    ? null
    : createElement(CompanyProfileForm, {
        canManage: true,
        isLapsed,
        organizationId: ORGANIZATION_ID,
        product,
      });
}

function openSettings({
  answers = {},
  isLapsed = false,
  product = PRODUCT,
  saveMs,
}: OpenOptions = {}) {
  const api = createProductApi(
    product,
    {
      "PATCH product": storeChanges,
      "POST profile-draft": async () => ({
        draft: { ...DRAFT, fromWebsite: true },
        status: "written",
      }),
      ...answers,
    },
    saveMs,
  );
  const page = createElement(ActiveOrganizationProvider, {
    children: createElement(Settings, { isLapsed }),
    organization: ORGANIZATION,
  });
  mount(createElement(api.Provider, null, page));

  return api;
}

// The answer to the first save comes when the test asks for it, with the status after it.
function openWithSlowSave() {
  const waiting: ((status: ProductDto["status"]) => void)[] = [];
  let isSlow = true;
  const api = openSettings({
    answers: {
      "PATCH product": async (body, search, stored) => {
        const status = isSlow
          ? await new Promise<ProductDto["status"]>((resolve) => waiting.push(resolve))
          : stored?.status;
        return { ...ProductSchema.parse(await storeChanges(body, search, stored)), status };
      },
    },
    product: UNDESCRIBED,
  });

  return {
    answer: async (status: ProductDto["status"] = "ready") => {
      isSlow = false;
      waiting.shift()?.(status);
      await wait(0);
    },
    api,
  };
}

function field(id: string): HTMLInputElement | HTMLTextAreaElement {
  const found = document.getElementById(id);

  if (found instanceof HTMLInputElement || found instanceof HTMLTextAreaElement) {
    return found;
  }

  throw new Error(`No field "${id}"`);
}

async function press(name: string): Promise<void> {
  await clickWithMouse(buttonNamed(name));
  await wait(0);
}

// An agent or a colleague saves it, and the page hears of that with the next poll.
async function storeElsewhere(
  api: ReturnType<typeof openSettings>,
  changes: Partial<ProductDto>,
): Promise<void> {
  const next = productFixture({ ...api.stored(), ...changes });
  await Promise.all([api.store(next), vi.advanceTimersByTimeAsync(0)]);
  await wait(0);
}

function rowsOf(name: string): string[] {
  return [...document.querySelectorAll<HTMLInputElement>(`input[aria-label^="${name}"]`)].map(
    ({ value }) => value,
  );
}

function shownValues(): Record<string, string | string[]> {
  return {
    description: field(DESCRIPTION).value,
    industry: document.getElementById(INDUSTRY)?.textContent ?? "",
    keyFeatures: rowsOf("Edit key feature"),
    socialProof: rowsOf("Edit social proof"),
  };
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
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("CompanyProfileForm", () => {
  it("saves each field by itself once it is left, with no Save button", async () => {
    const api = openSettings();
    typeInto(field(NAME), "Acme Next ");
    typeInto(field(DESCRIPTION), "Reminds everyone.");
    await leaveField();

    expect(api.saves()).toEqual([{ name: "Acme Next" }, { description: "Reminds everyone." }]);
    expect(pageText().match(/Saved/gu)).toHaveLength(2);
    expect(() => buttonNamed("Save")).toThrow();
    expect(isUnsaved()).toBe(false);
  });

  it("saves a list once a row is added, left or removed, and never a blank row", async () => {
    const api = openSettings();
    typeInto(inputNamed("Add key feature"), "Invoices ");
    act(() => inputNamed("Add key feature").focus());
    await wait(0);
    expect(api.saves()).toEqual([{ keyFeatures: ["Reminders", "Invoices"] }]);

    await press("Remove key feature 1");
    await wait(time.ONE_SECOND);

    expect(api.saves().slice(1)).toEqual([{ keyFeatures: ["Invoices"] }]);
  });

  it("keeps the text after a failed save with the reason, and saves it with Try again", async () => {
    const answer = vi.fn<Answers[string]>(storeChanges).mockResolvedValueOnce(undefined);
    const api = openSettings({ answers: { "PATCH product": answer } });
    typeInto(field(DESCRIPTION), "Reminds everyone.");
    await leaveField();

    expect(field(DESCRIPTION).value).toBe("Reminds everyone.");
    expect(pageText()).toContain(FAILED);
    expect(isUnsaved()).toBe(true);

    await press("Try again");
    expect(api.stored()?.description).toBe("Reminds everyone.");
    expect(pageText()).not.toContain(FAILED);
    expect(isUnsaved()).toBe(false);
  });

  it("never empties a field that can't be empty, and asks before leaving", async () => {
    const api = openSettings();
    typeInto(field(DESCRIPTION), " ");
    await leaveField();
    await wait(LONG);

    expect(field(DESCRIPTION).getAttribute("aria-invalid")).toBe("true");
    expect(api.saves()).toEqual([]);
    expect(isUnsaved()).toBe(true);
  });
});

describe("writing the profile from the website", () => {
  it("saves what it wrote, keeps the other fields, and Undo brings the old profile back", async () => {
    const product = { ...PRODUCT, industry: null, socialProof: [] };
    const api = openSettings({ product });
    typeInto(field(NAME), "Acme Next");
    typeInto(field(DESCRIPTION), "Reminds everyone.");

    await press(WRITE);
    await wait(0);

    expect(api.calls).toContainEqual({
      body: { description: "Reminds everyone." },
      name: "POST profile-draft",
    });
    expect(api.stored()).toMatchObject({ ...DRAFT, name: "Acme Next" });
    expect(field(DESCRIPTION).value).toBe(DRAFT.description);
    expect(field(KEY_FEATURES).value).toBe("Automatic reminders");
    expect(pageText()).toContain(SAVED_NOTE);

    await press("Undo");
    await wait(0);

    expect(api.stored()).toMatchObject({
      description: "Reminds everyone.",
      industry: null,
      keyFeatures: ["Reminders"],
      name: "Acme Next",
      socialProof: [],
    });
    expect(field(DESCRIPTION).value).toBe("Reminds everyone.");
    expect(pageText()).not.toContain("Undo");
    expect(isUnsaved()).toBe(false);
  });

  it("locks the fields while it writes", async () => {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    openSettings({ answers: { "POST profile-draft": () => promise } });

    await press(WRITE);
    expect(field(DESCRIPTION).matches(":disabled")).toBe(true);
    expect(pageText()).toContain("Reading acme.example");

    resolve({ reason: "unavailable", status: "refused" });
    await wait(0);
    expect(field(DESCRIPTION).matches(":disabled")).toBe(false);
  });

  it("offers Undo until a field it filled is edited", async () => {
    openSettings();
    await press(WRITE);
    await wait(LONG);

    typeInto(field(NAME), "Acme Next");
    expect(pageText()).toContain("Undo");

    typeInto(field(SOCIAL_PROOF), "600 studios");
    expect(pageText()).not.toContain("Undo");
  });

  it("offers no Undo any more once somebody else changed a field it filled", async () => {
    for (const theirs of [
      { description: "Reminds late payers in Spain." },
      { industry: "Finance" },
      { keyFeatures: [...DRAFT.keyFeatures, "Added by an agent"] },
      { socialProof: [] },
    ]) {
      const api = openSettings();
      await press(WRITE);
      await wait(LONG);
      await storeElsewhere(api, { name: "Renamed by an agent" });
      expect(pageText(), "it did not fill the name").toContain("Undo");
      const saves = api.saves().length;

      await storeElsewhere(api, theirs);

      expect(pageText()).not.toContain("Undo");
      expect(pageText()).not.toContain("and saved");
      await storeElsewhere(api, DRAFT);
      expect(pageText(), "what they had is not known to be there").not.toContain("Undo");
      expect(api.saves()).toHaveLength(saves);
      act(unmountAll);
    }
  });

  it("doesn't say that it is saved when a part of it isn't", async () => {
    const answer: Answers[string] = (body, search, stored) =>
      "description" in Object(body)
        ? Promise.resolve(undefined)
        : storeChanges(body, search, stored);
    openSettings({ answers: { "PATCH product": answer } });

    await press(WRITE);
    await wait(0);

    expect(field(DESCRIPTION).value).toBe(DRAFT.description);
    expect(pageText()).toContain("Try again");
    expect(pageText()).not.toContain("and saved");
    expect(pageText()).toContain("Undo");
  });

  it.each([
    [
      "the day's limit",
      async () => ({ reason: "limit_reached", status: "refused" }),
      "today's limit",
    ],
    [
      "a silent website",
      async () => ({ reason: "not_understood", status: "refused" }),
      "doesn't say",
    ],
    ["a broken request", async () => undefined, "nothing was changed"],
  ])("explains %s, and changes nothing", async (_reason, answer, text) => {
    const api = openSettings({ answers: { "POST profile-draft": answer } });

    await press(WRITE);
    await wait(LONG);

    expect(pageText()).toContain(text);
    expect(field(DESCRIPTION).value).toBe(PRODUCT.description);
    expect(field(DESCRIPTION).matches(":disabled")).toBe(false);
    expect(api.saves()).toEqual([]);
  });
});

const KEPT = "Fields changed meanwhile stay as they are.";
const NOTHING_NOTE = `Nothing was filled in. ${KEPT}`;
const SLOW_MS = 300;

type Heard = "heard of it" | "not heard of it yet";

// The user has asked, and the text is still being written.
async function askToWrite(options: OpenOptions = {}) {
  const written = Promise.withResolvers<unknown>();
  const api = openSettings({
    answers: { "POST profile-draft": () => written.promise },
    ...options,
  });

  return {
    answer: async (draft: Partial<typeof DRAFT> = {}) => {
      written.resolve({ draft: { ...DRAFT, ...draft, fromWebsite: true }, status: "written" });
      await wait(0);
      await wait(0);
    },
    api,
    // Others store it, and the page has heard of that or not.
    storeTheirs: async (heard: Heard, theirs: Partial<typeof DRAFT>) => {
      if (heard === "heard of it") {
        await storeElsewhere(api, theirs);
      } else {
        api.editElsewhere(theirs);
      }
    },
  };
}

// It takes up to a minute, and others go on meanwhile.
describe.each<[Heard]>([["heard of it"], ["not heard of it yet"]])(
  "a change that somebody else stores while the website is read, and the page has %s",
  (heard) => {
    it.each<[string, Partial<typeof DRAFT>]>([
      ["a description", { description: "Reminds late payers in Spain." }],
      ["an industry", { industry: "Finance" }],
      ["a key feature next to ours", { keyFeatures: ["Reminders", "Theirs"] }],
      ["one key feature less", { keyFeatures: ["Invoices"] }],
      ["social proof", { socialProof: ["Used by 12 friends"] }],
      [
        "several at once",
        { description: "Reminds late payers in Spain.", keyFeatures: ["Reminders", "Theirs"] },
      ],
    ])("stays: %s, and Undo leaves it alone", async (_case, theirs) => {
      const product = { ...PRODUCT, keyFeatures: ["Reminders", "Invoices"] };
      const { answer, api, storeTheirs } = await askToWrite({ product });
      await press(WRITE);
      await storeTheirs(heard, theirs);

      await answer();
      await wait(LONG);

      expect(api.stored()).toEqual({ ...product, ...DRAFT, ...theirs });
      expect(pageText()).toContain(`${SAVED_NOTE} ${KEPT}`);
      for (const [name, value] of Object.entries({ ...DRAFT, ...theirs })) {
        expect(shownValues()[name], name).toEqual(value);
      }

      await press("Undo");
      await wait(LONG);

      expect(api.stored()).toEqual({ ...product, ...theirs });
      expect(pageText()).not.toContain(KEPT);
      expect(isUnsaved()).toBe(false);
    });

    it("stays in all four fields: nothing is stored, there is no Undo, and it can be written again", async () => {
      const theirs = {
        description: "Reminds late payers in Spain.",
        industry: "Finance",
        keyFeatures: ["Theirs"],
        socialProof: ["Used by 12 friends"],
      };
      const { answer, api, storeTheirs } = await askToWrite();
      await press(WRITE);
      await storeTheirs(heard, theirs);

      await answer();
      await wait(LONG);

      expect(api.saves()).toEqual([]);
      expect(api.stored()).toEqual({ ...PRODUCT, ...theirs });
      expect(pageText()).toContain(NOTHING_NOTE);
      expect(pageText()).not.toContain("Written from");
      expect(() => buttonNamed("Undo")).toThrow();

      await press(WRITE);
      await wait(LONG);
      expect(api.stored()).toMatchObject(DRAFT);
      expect(pageText()).toContain(SAVED_NOTE);
      expect(pageText()).not.toContain(KEPT);
    });

    it("stays when the user had emptied the field to have it written", async () => {
      const { answer, api, storeTheirs } = await askToWrite();
      typeInto(field(DESCRIPTION), " ");
      await press(WRITE);
      await storeTheirs(heard, { description: "Reminds late payers in Spain." });

      await answer();
      await wait(LONG);

      expect(api.stored()).toEqual({
        ...PRODUCT,
        ...DRAFT,
        description: "Reminds late payers in Spain.",
      });
    });

    it("stays next to a first description that waits for the button, which nothing sends", async () => {
      const { answer, api, storeTheirs } = await askToWrite({ product: UNDESCRIBED });
      typeInto(field(DESCRIPTION), "Reminds late");
      await press(WRITE);
      await storeTheirs(heard, { description: "Theirs." });

      await answer();
      await storeElsewhere(api, { status: "ready" });
      await wait(LONG);

      expect(field(DESCRIPTION).value, "what was typed is not lost").toBe("Reminds late");
      expect(pageText()).toContain("Another description was saved");
      expect(pageText()).toContain(KEPT);
      expect(isUnsaved()).toBe(true);
      expect(api.stored()).toMatchObject({ ...DRAFT, description: "Theirs." });

      await press("Undo");
      await wait(LONG);
      expect(field(DESCRIPTION).value).toBe("Reminds late");
      expect(api.stored()).toMatchObject({ description: "Theirs.", industry: null });
      expect(api.saves()).not.toContainEqual(
        expect.objectContaining({ description: expect.anything() }),
      );
    });
  },
);

it("keeps a feature of theirs in the list that the user had emptied when the website was asked", async () => {
  const { answer, api } = await askToWrite();
  await press("Remove key feature 1");
  await storeElsewhere(api, { keyFeatures: ["Reminders", "Theirs"] });
  await press(WRITE);
  api.editElsewhere({ keyFeatures: ["Reminders", "Theirs", "Newer"] });
  await answer();
  await wait(LONG);
  expect(rowsOf("Edit key feature"), "it stays emptied").toEqual([]);

  typeInto(inputNamed("Add key feature"), "Mine");
  await leaveField();

  expect(api.stored()?.keyFeatures).toEqual(["Theirs", "Newer", "Mine"]);
});

describe("Undo of what was written from the website", () => {
  it("leaves alone what somebody else stored since, before the page has heard of it", async () => {
    const theirs = {
      description: "Reminds late payers in Spain.",
      keyFeatures: ["Automatic reminders", "Theirs"],
    };
    const api = openSettings();
    await press(WRITE);
    await wait(LONG);
    api.editElsewhere(theirs);

    await press("Undo");
    await wait(LONG);

    expect(api.stored()).toEqual({
      ...PRODUCT,
      description: theirs.description,
      keyFeatures: ["Theirs", "Reminders"],
    });
    expect(field(DESCRIPTION).value).toBe(theirs.description);
    expect(isUnsaved()).toBe(false);
  });

  it("takes back what is still being saved, and nothing that somebody else was first with", async () => {
    const theirs = { industry: "Finance", keyFeatures: ["Theirs"] };
    const api = openSettings({ saveMs: SLOW_MS });
    await press(WRITE);
    api.editElsewhere(theirs);
    await wait(SLOW_MS + 1);

    await press("Undo");
    await wait(LONG);

    expect(api.stored()).toEqual({ ...PRODUCT, ...theirs });
    expect(shownValues()).toMatchObject({
      description: PRODUCT.description,
      ...theirs,
      socialProof: [],
    });
    expect(isUnsaved()).toBe(false);
  });

  it("brings back what was typed right before, also while that is still being saved", async () => {
    const { answer, api } = await askToWrite({ saveMs: SLOW_MS });
    typeInto(field(DESCRIPTION), "Reminds everyone. ");
    await press(WRITE);
    await answer();
    await wait(LONG);
    expect(api.stored()).toMatchObject(DRAFT);
    expect(pageText()).toContain(SAVED_NOTE);
    expect(pageText()).not.toContain(KEPT);

    await press("Undo");
    await wait(LONG);

    expect(api.stored()).toEqual({ ...PRODUCT, description: "Reminds everyone." });
  });

  it("brings back a first description that was typed and not sent, and still doesn't send it", async () => {
    const { answer, api } = await askToWrite({ product: UNDESCRIBED });
    typeInto(field(DESCRIPTION), "Reminds late");
    await press(WRITE);
    await answer();
    await wait(LONG);
    expect(field(DESCRIPTION).value).toBe(DRAFT.description);
    expect(pageText()).toContain("Check the description, then start finding leads below.");

    await press("Undo");
    await wait(LONG);

    expect(field(DESCRIPTION).value).toBe("Reminds late");
    expect(api.stored()).toEqual(UNDESCRIBED);
    expect(isUnsaved()).toBe(true);

    await storeElsewhere(api, { description: "Theirs.", status: "ready" });
    await wait(LONG);
    expect(field(DESCRIPTION).value, "it is the user's own again").toBe("Reminds late");
    expect(pageText()).toContain("Another description was saved");
    expect(api.saves().filter((saved) => "description" in Object(saved))).toEqual([]);
  });
});

// Asking tries it once more, because it is lost when the text takes its place.
describe("the user's own text that could not be saved when the website is asked for", () => {
  const MINE = "Reminds everyone.";

  async function askWithFailedText(failures: number) {
    const answer = vi.fn<Answers[string]>(storeChanges);
    Array.from({ length: failures }).forEach(() => answer.mockResolvedValueOnce(undefined));
    const api = openSettings({ answers: { "PATCH product": answer } });
    typeInto(field(DESCRIPTION), MINE);
    await leaveField();
    expect(pageText()).toContain(FAILED);

    await press(WRITE);
    await wait(LONG);

    return api;
  }

  it("makes way once it is stored, and Undo brings it back", async () => {
    const api = await askWithFailedText(1);
    expect(api.stored()).toMatchObject(DRAFT);
    expect(pageText()).toContain(SAVED_NOTE);
    expect(pageText()).not.toContain(KEPT);

    await press("Undo");
    await wait(LONG);
    expect(api.stored()).toEqual({ ...PRODUCT, description: MINE });
  });

  it("stays with its reason when it still can't be, and Undo leaves it alone", async () => {
    const api = await askWithFailedText(2);
    expect(api.stored()).toEqual({ ...PRODUCT, ...DRAFT, description: PRODUCT.description });
    expect(field(DESCRIPTION).value).toBe(MINE);
    expect(pageText()).toContain(FAILED);
    expect(pageText()).toContain(KEPT);

    await press("Undo");
    await wait(LONG);
    expect(field(DESCRIPTION).value).toBe(MINE);
    expect(api.stored()).toEqual(PRODUCT);
    expect(isUnsaved()).toBe(true);
  });
});

describe("the note about what was written from the website", () => {
  it("does not call a field changed meanwhile that already said the same, or that the website says nothing about", async () => {
    const socialProof = ["Used by 12 friends"];
    const { answer, api } = await askToWrite({ product: { ...PRODUCT, socialProof } });
    await press(WRITE);
    await answer({ industry: "Software", socialProof: [] });
    await wait(LONG);

    expect(api.saves()).toEqual([
      { description: DRAFT.description },
      { keyFeatures: DRAFT.keyFeatures },
    ]);
    expect(shownValues()).toMatchObject({ socialProof });
    expect(pageText()).toContain(SAVED_NOTE);
    expect(pageText()).not.toContain(KEPT);
  });

  it("does not call a first description saved that still waits, also once the product needs none", async () => {
    const { answer, api } = await askToWrite({ product: UNDESCRIBED });
    await press(WRITE);
    await storeElsewhere(api, { status: "ready" });

    await answer();
    await wait(LONG);

    expect(field(DESCRIPTION).value).toBe(DRAFT.description);
    expect(api.stored()).toMatchObject({ ...DRAFT, description: null });
    expect(pageText()).toContain("Undo");
    expect(pageText()).not.toContain("and saved");
    expect(isUnsaved()).toBe(true);
  });

  it("gives way on Try again to what somebody stored since the save failed", async () => {
    let isDown = true;
    const api = openSettings({
      answers: {
        "PATCH product": (body, search, stored) =>
          isDown && "description" in Object(body)
            ? Promise.resolve(undefined)
            : storeChanges(body, search, stored),
      },
    });
    await press(WRITE);
    await wait(LONG);
    expect(pageText()).not.toContain("and saved");
    expect(pageText()).not.toContain(KEPT);

    isDown = false;
    api.editElsewhere({ description: "Reminds late payers in Spain." });
    await press("Try again");
    await wait(LONG);

    expect(api.stored()).toEqual({
      ...PRODUCT,
      ...DRAFT,
      description: "Reminds late payers in Spain.",
    });
    expect(pageText()).toContain(`${SAVED_NOTE} ${KEPT}`);
  });

  it("is written into the store only as far as nobody was first, also after the page was left", async () => {
    const api = openSettings({ saveMs: SLOW_MS });
    await press(WRITE);
    api.editElsewhere({ industry: "Finance" });
    act(unmountAll);
    await wait(LONG);

    expect(api.stored()).toEqual({ ...PRODUCT, ...DRAFT, industry: "Finance" });
  });
});

// It starts the paid build of the whole profile and its searches.
describe("the first description", () => {
  it("is never sent by typing, waiting, leaving the field or hiding the tab", async () => {
    const api = openSettings({ product: UNDESCRIBED });
    typeInto(field(DESCRIPTION), "Reminds late");
    await wait(LONG);
    await leaveField();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    await wait(LONG);

    expect(isUnsaved(), "leaving the page would lose it, so it asks").toBe(true);
    act(unmountAll);
    await wait(LONG);

    expect(api.saves()).toEqual([]);
  });

  it("goes out once with the button, after the other fields", async () => {
    const api = openSettings({ product: UNDESCRIBED });
    expect(buttonNamed(START).getAttribute("aria-disabled")).toBe("true");
    await press(START);
    expect(api.saves()).toEqual([]);

    typeInto(field(DESCRIPTION), "Reminds late payers. ");
    typeInto(field(NAME), "Acme Next");
    expect(buttonNamed(START).getAttribute("aria-disabled")).not.toBe("true");
    await press(START);
    await press(START);
    await wait(LONG);

    expect(api.saves()).toEqual([{ name: "Acme Next" }, { description: "Reminds late payers." }]);
    expect(isUnsaved()).toBe(false);
  });

  it("saves what was typed on meanwhile once the profile is written, and never before", async () => {
    const { api, answer } = openWithSlowSave();
    typeInto(field(DESCRIPTION), "Reminds late payers");
    await press(START);
    typeInto(field(DESCRIPTION), "Reminds late payers of studios");
    await answer("building");
    await leaveField();
    await wait(LONG);

    expect(api.saves()).toEqual([{ description: "Reminds late payers" }]);
    expect(pageText()).toContain("Your description isn't saved yet. Huglead is writing");
    expect(pageText(), "it is the user's own").not.toContain("Another description");
    expect(isUnsaved()).toBe(true);

    await storeElsewhere(api, { status: "ready" });
    await wait(LONG);

    expect(api.saves().slice(1)).toEqual([{ description: "Reminds late payers of studios" }]);
    expect(field(DESCRIPTION).value).toBe("Reminds late payers of studios");
    expect(pageText()).not.toContain("isn't saved");
    expect(isUnsaved()).toBe(false);
  });

  it("lets the other fields save themselves without it", async () => {
    const api = openSettings({ product: UNDESCRIBED });
    typeInto(field(DESCRIPTION), "Reminds late");
    typeInto(field(NAME), "Acme Next");
    await leaveField();
    await wait(LONG);

    expect(api.saves()).toEqual([{ name: "Acme Next" }]);
  });

  it("waits for the button also when the website gave it, and Undo takes it away", async () => {
    const api = openSettings({ product: UNDESCRIBED });
    await press(WRITE);
    await wait(LONG);

    expect(field(DESCRIPTION).value).toBe(DRAFT.description);
    expect(api.stored()).toMatchObject({ ...DRAFT, description: null });
    expect(pageText()).not.toContain("saved");
    expect(isUnsaved()).toBe(true);

    await press("Undo");
    await wait(LONG);
    expect(field(DESCRIPTION).value).toBe("");
    expect(api.stored()).toMatchObject({ description: null, industry: null, keyFeatures: [] });
    expect(isUnsaved()).toBe(false);
  });

  it("promises no leads while no plan is active, but needs the button all the same", async () => {
    const api = openSettings({ isLapsed: true, product: UNDESCRIBED });
    typeInto(field(DESCRIPTION), "Reminds late payers.");
    await leaveField();
    await wait(LONG);
    expect(api.saves()).toEqual([]);

    await press("Save description");
    expect(api.saves()).toEqual([{ description: "Reminds late payers." }]);
  });
});

// What was typed was never meant to be sent without the button.
describe("the first description, when somebody else saves one meanwhile", () => {
  const MINE = "Reminds late";
  const THEIRS = "Reminds late payers for small studios.";
  const SAVE_MINE = "Save mine";
  const TAKE_THEIRS = "Use the saved one";

  it("stays unsaved next to theirs, whatever the user does, and leaving asks first", async () => {
    const api = openSettings({ product: UNDESCRIBED });
    typeInto(field(DESCRIPTION), MINE);
    await leaveField();

    await storeElsewhere(api, { description: THEIRS, status: "building" });
    expect(field(DESCRIPTION).value).toBe(MINE);
    expect(pageText()).toContain(THEIRS);
    expect(buttonNamed(SAVE_MINE).getAttribute("aria-disabled"), "the build runs").toBe("true");
    expect(() => buttonNamed(START)).toThrow();

    await storeElsewhere(api, { status: "ready" });
    expect(buttonNamed(SAVE_MINE).getAttribute("aria-disabled")).not.toBe("true");
    typeInto(field(DESCRIPTION), `${MINE} payers`);
    await wait(LONG);
    await leaveField();
    expect(isUnsaved()).toBe(true);
    act(unmountAll);
    await wait(LONG);

    expect(api.saves()).toEqual([]);
  });

  it("replaces theirs only with Save mine, and saves itself from then on", async () => {
    const api = openSettings({ product: UNDESCRIBED });
    typeInto(field(DESCRIPTION), MINE);
    await storeElsewhere(api, { description: THEIRS, status: "ready" });

    await press(SAVE_MINE);
    expect(api.saves()).toEqual([{ description: MINE }]);
    expect(pageText()).not.toContain(SAVE_MINE);
    expect(document.activeElement).toBe(field(DESCRIPTION));

    typeInto(field(DESCRIPTION), "Reminds late payers.");
    await leaveField();
    expect(api.saves().slice(1)).toEqual([{ description: "Reminds late payers." }]);
    expect(isUnsaved()).toBe(false);
  });

  it("saves what was typed on while Save mine was being sent, and says nothing of theirs", async () => {
    const { api, answer } = openWithSlowSave();
    typeInto(field(DESCRIPTION), MINE);
    await storeElsewhere(api, { description: THEIRS, status: "ready" });
    await press(SAVE_MINE);
    typeInto(field(DESCRIPTION), `${MINE} payers`);

    await answer();
    expect(pageText()).not.toContain("saved while you were writing");
    expect(() => buttonNamed(SAVE_MINE)).toThrow();
    await wait(LONG);

    expect(api.saves()).toEqual([{ description: MINE }, { description: `${MINE} payers` }]);
    expect(isUnsaved()).toBe(false);
  });

  it("makes room for theirs with Use the saved one, which saves nothing", async () => {
    const api = openSettings({ product: UNDESCRIBED });
    typeInto(field(DESCRIPTION), MINE);
    await storeElsewhere(api, { description: THEIRS, status: "ready" });

    await press(TAKE_THEIRS);
    await wait(LONG);

    expect(field(DESCRIPTION).value).toBe(THEIRS);
    expect(pageText()).not.toContain(TAKE_THEIRS);
    expect(document.activeElement).toBe(field(DESCRIPTION));
    expect(isUnsaved()).toBe(false);
    expect(api.saves()).toEqual([]);
  });

  it("shows theirs without an active plan too, where the button stays", async () => {
    const api = openSettings({ isLapsed: true, product: UNDESCRIBED });
    typeInto(field(DESCRIPTION), MINE);

    await storeElsewhere(api, { description: THEIRS });
    expect(pageText()).toContain(THEIRS);
    expect(() => buttonNamed("Save description")).toThrow();

    await press(SAVE_MINE);
    expect(api.saves()).toEqual([{ description: MINE }]);
    expect(buttonNamed("Save description").getAttribute("aria-disabled")).toBe("true");
  });
});
