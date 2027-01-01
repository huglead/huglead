// @vitest-environment happy-dom
import { targetLocations } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import { act, createElement, type ComponentType } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OnboardingCompetitorsStep } from "../../src/components/organizations/OnboardingCompetitorsStep";
import { OnboardingKeywordsStep } from "../../src/components/organizations/OnboardingKeywordsStep";
import { OnboardingReviewStep } from "../../src/components/organizations/OnboardingReviewStep";
import { OnboardingSignalsStep } from "../../src/components/organizations/OnboardingSignalsStep";
import type { OnboardingTargetingStepProps } from "../../src/components/organizations/OnboardingTargetingStep";
import { useKeywordIdeas } from "../../src/hooks/useKeywordIdeas";
import { useTargetingDraft } from "../../src/hooks/useTargetingDraft";
import {
  buttonNamed,
  click,
  endPointer,
  inputNamed,
  labelledInput,
  mount,
  press,
  pressPointer,
  typeInto,
  unmountAll,
  until,
} from "../support/dom";
import {
  createProductApi,
  ORGANIZATION_ID,
  storeChanges,
  useStoredProduct,
} from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("@huglead/shared/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@huglead/shared/constants")>()),
  launchStage: "paid",
}));

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const ASK = "POST keyword-suggestions";
const SAVE = "PATCH product";
const SEARCH = "GET companies";
const GLOBEX = {
  domain: "globex.example",
  linkedinUrl: null,
  logoUrl: null,
  name: "Globex",
  xHandle: null,
};
const WRITTEN = productFixture({
  idealCustomer: "Owners of small cafes",
  keywordSuggestions: ["shop sign", "menu design"],
  keywords: ["cafe logo"],
  offer: "Logos in a week",
  status: "ready",
  trackedEvents: ["funding"],
});

type Step = ComponentType<OnboardingTargetingStepProps>;

const onSaved = vi.fn<() => void>();

function ReviewStep(props: Readonly<OnboardingTargetingStepProps>) {
  return createElement(OnboardingReviewStep, { ...props, isStarting: false, problem: null });
}

interface ScreenProps {
  step: Step;
}

function Screen({ step }: Readonly<ScreenProps>) {
  const product = useStoredProduct();

  return createElement(step, {
    ideas: useKeywordIdeas(ORGANIZATION_ID),
    onBack: vi.fn<() => void>(),
    onSaved,
    organizationId: ORGANIZATION_ID,
    product,
    progress: null,
    targeting: useTargetingDraft({ organizationId: ORGANIZATION_ID, product }),
  });
}

function openStep(
  step: Step,
  product: ProductDto,
  answers: Parameters<typeof createProductApi>[1] = {},
) {
  const api = createProductApi(product, { [SAVE]: storeChanges, ...answers });
  mount(createElement(api.Provider, null, createElement(Screen, { step })));

  return {
    ...api,
    paid: () => api.names().filter((name) => name === SEARCH || name === "GET details"),
    asks: (name: string) => api.names().filter((called) => called === name).length,
  };
}

function settle(milliseconds = 10): Promise<void> {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, milliseconds));
  });
}

async function submit(name = "Continue"): Promise<void> {
  click(buttonNamed(name));
  await settle();
}

async function saveStep(name = "Continue"): Promise<void> {
  click(buttonNamed(name));
  await until(() => expect(onSaved).toHaveBeenCalledOnce());
}

async function searchSettles(): Promise<void> {
  await settle(450);
  await settle();
}

function byRole(role: string): string[] {
  return [...document.querySelectorAll(`[role="${role}"]`)].map(({ textContent }) => textContent);
}

function chosen(): string[] {
  return [...document.querySelectorAll("button[aria-label^='Remove ']")].map(
    (button) => button.getAttribute("aria-label")?.replace("Remove ", "") ?? "",
  );
}

function suggested(): string[] {
  return [...document.querySelectorAll("[data-suggestion]")].map(({ textContent }) => textContent);
}

async function leaveDialog(name: string): Promise<void> {
  click(buttonNamed(name, document.querySelector('[role="dialog"]') ?? undefined));
  await settle(200);
}

async function addCompetitor(text: string): Promise<void> {
  click(buttonNamed("Add competitor"));
  typeInto(labelledInput("Name"), text);
  await leaveDialog("Add");
}

afterEach(() => {
  unmountAll();
  onSaved.mockReset();
});

describe("the signals step", () => {
  const checked = () =>
    [...document.querySelectorAll('[role="switch"][aria-checked="true"]')].map(
      (event) =>
        document.getElementById(event.getAttribute("aria-labelledby") ?? "")?.textContent ?? "",
    );

  it("saves the defaults it was given, also when nothing was touched", async () => {
    const api = openStep(OnboardingSignalsStep, WRITTEN);
    expect(checked()).toEqual(["Funding"]);

    await saveStep();
    expect(api.saves()).toEqual([{ trackedEvents: ["funding"] }]);
  });

  it("saves an empty choice", async () => {
    const api = openStep(OnboardingSignalsStep, WRITTEN);
    act(() => document.querySelector<HTMLElement>('[role="switch"]')?.click());
    expect(checked()).toEqual([]);

    await saveStep();
    expect(api.saves()).toEqual([{ trackedEvents: [] }]);
  });
});

describe("the keywords step", () => {
  it("adds a suggestion, and offers it again once it is removed", async () => {
    const api = openStep(OnboardingKeywordsStep, WRITTEN);

    click(buttonNamed("Add shop sign"));
    expect(chosen()).toEqual(["cafe logo", "shop sign"]);
    expect(suggested()).toEqual(["menu design"]);
    expect(document.activeElement).toBe(buttonNamed("Add menu design"));

    click(buttonNamed("Add menu design"));
    expect(suggested()).toEqual([]);
    expect(document.activeElement).not.toBe(document.body);

    click(buttonNamed("Remove shop sign"));
    expect(suggested()).toEqual(["shop sign"]);

    await saveStep();
    expect(api.saves()).toEqual([{ keywords: ["cafe logo", "menu design"] }]);
  });

  it("stays usable while it looks for more, and keeps what was typed and added", async () => {
    let answerAsk: (value: unknown) => void = () => undefined;
    const api = openStep(OnboardingKeywordsStep, WRITTEN, {
      [ASK]: () => new Promise((resolve) => (answerAsk = resolve)),
    });

    click(buttonNamed("Suggest more"));
    await until(() => expect(api.asks(ASK)).toBe(1));
    expect(buttonNamed("Suggesting\u2026").getAttribute("aria-busy")).toBe("true");
    click(buttonNamed("Add shop sign"));
    typeInto(inputNamed("Add keyword"), "half typed");

    answerAsk({
      added: 1,
      product: { ...WRITTEN, keywordSuggestions: ["shop sign", "menu design", "door sign"] },
      status: "found",
    });
    await until(() => expect(byRole("status")).toContain("More suggestions added."));

    expect(chosen()).toEqual(["cafe logo", "shop sign"]);
    expect(suggested()).toEqual(["menu design", "door sign"]);
    expect(inputNamed("Add keyword").value).toBe("half typed");
    expect(buttonNamed("Suggest more")).toBeDefined();
  });

  it.each([
    ["nothing new", { added: 0, product: WRITTEN, status: "found" }, "We found no new keywords."],
    ["the limit", { reason: "limit_reached", status: "refused" }, "You've reached the limit."],
    ["a failure", undefined, "That didn't work. Try again, or add your own."],
  ])("explains %s, and still takes a keyword typed by hand", async (_case, answer, text) => {
    openStep(OnboardingKeywordsStep, WRITTEN, { [ASK]: () => Promise.resolve(answer) });

    click(buttonNamed("Suggest more"));
    await until(() =>
      expect(byRole("status").some((status) => status.startsWith(text))).toBe(true),
    );

    typeInto(inputNamed("Add keyword"), "door sign");
    press("Enter");
    expect(chosen()).toEqual(["cafe logo", "door sign"]);
  });

  it("does not offer more to someone who fills it in alone", () => {
    openStep(OnboardingKeywordsStep, productFixture({ status: "ready" }));

    expect(() => buttonNamed("Suggest more")).toThrow();
    expect(() => buttonNamed("Continue without keywords")).toThrow();
  });

  it("goes on without keywords", async () => {
    const api = openStep(OnboardingKeywordsStep, WRITTEN);
    typeInto(inputNamed("Add keyword"), "door sign");

    await saveStep("Continue without keywords");
    expect(api.saves()).toEqual([{ keywords: [] }]);
    expect(chosen()).toEqual([]);
    expect(inputNamed("Add keyword").value).toBe("");
  });
});

describe("a full list of keywords", () => {
  const NINE = Array.from({ length: 9 }, (_item, index) => `keyword ${String(index)}`);

  it("shows no suggestions and asks for none, until a keyword is removed", () => {
    openStep(OnboardingKeywordsStep, { ...WRITTEN, keywords: NINE });

    click(buttonNamed("Add shop sign"));
    expect(chosen()).toEqual([...NINE, "shop sign"]);
    expect(suggested()).toEqual([]);
    expect(() => buttonNamed("Suggest more")).toThrow();
    expect(document.activeElement).not.toBe(document.body);

    click(buttonNamed("Remove keyword 0"));
    expect(suggested()).toEqual(["menu design"]);
    expect(buttonNamed("Suggest more")).toBeDefined();
  });

  it("keeps a typed keyword that no longer fits, names the limit, and does not go on without it", async () => {
    const api = openStep(OnboardingKeywordsStep, { ...WRITTEN, keywords: NINE });
    typeInto(inputNamed("Add keyword"), "door sign");
    const suggestion = buttonNamed("Add shop sign");
    pressPointer(suggestion);
    endPointer(suggestion, "mouseup");
    click(suggestion);
    await settle();

    await until(() => expect(document.body.textContent).toContain("10 is the most you can add."));
    expect(chosen()).toEqual([...NINE, "shop sign"]);
    expect(inputNamed("Add keyword").value).toBe("door sign");
    expect(document.body.textContent).not.toContain("You already have");

    await submit();
    await until(() => expect(document.activeElement).toBe(inputNamed("Add keyword")));
    expect(onSaved).not.toHaveBeenCalled();
    expect(api.saves()).toEqual([]);

    click(buttonNamed("Remove keyword 0"));
    await saveStep();
    expect(api.saves()).toEqual([{ keywords: [...NINE.slice(1), "shop sign", "door sign"] }]);
  });
});

describe("an agent who changes the keywords before the person continues", () => {
  it("has its keyword saved too", async () => {
    const api = openStep(OnboardingKeywordsStep, WRITTEN);
    click(buttonNamed("Add shop sign"));

    api.editElsewhere({ keywords: ["cafe logo", "from an agent"] });
    await saveStep();
    expect(api.saves()).toEqual([{ keywords: ["cafe logo", "from an agent", "shop sign"] }]);
  });

  it("holds the step with a reason when there is no room for both", async () => {
    const nine = Array.from({ length: 9 }, (_item, index) => `keyword ${String(index)}`);
    const api = openStep(OnboardingKeywordsStep, { ...WRITTEN, keywords: nine });
    click(buttonNamed("Add shop sign"));

    api.editElsewhere({ keywords: [...nine, "from an agent"] });
    await submit();

    await until(() =>
      expect(document.body.textContent).toContain(
        "Someone else added keywords, and only 10 fit. Remove 1 to save.",
      ),
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(api.saves()).toEqual([]);
    expect(chosen()).toEqual([...nine, "shop sign"]);

    click(buttonNamed("Remove keyword 0"));
    await saveStep();
    expect(api.saves()).toEqual([{ keywords: [...nine.slice(1), "from an agent", "shop sign"] }]);
  });
});

describe("the competitors step", () => {
  const HOSTILE = "<img src=x onerror=alert(1)>";
  const DETAILS = "GET details";
  const PAGE = "https://linkedin.com/company/initech";
  const LOGO = "https://media.brand.dev/initech.png";
  const EMPTY = { domain: null, linkedinUrl: null, logoUrl: null, name: "", xHandle: null };
  const INITECH = {
    domain: "initech.example",
    linkedinUrl: PAGE,
    logoUrl: LOGO,
    name: "Initech",
    xHandle: "initechhq",
  };
  const COMPANIES = [
    {
      description: "Signs for cafes",
      linkedinUrl: PAGE,
      logoUrl: "https://media.licdn.com/initech.png",
      name: "Initech",
    },
    {
      description: "<a href='https://evil.example'>Free</a>",
      linkedinUrl: "https://linkedin.com/company/initech-2",
      logoUrl: "https://evil.example/track.png",
      name: `Initech ${HOSTILE}`,
    },
  ];
  const { name: _name, ...FOUND_DETAILS } = INITECH;

  function paying(details: unknown = { details: FOUND_DETAILS, status: "found" }) {
    return {
      [DETAILS]: () => Promise.resolve(details),
      [SEARCH]: () => Promise.resolve({ companies: COMPANIES, status: "found" }),
    };
  }

  function fields(): string[] {
    return ["Name", "Website", "LinkedIn", "X"].map((label) => labelledInput(label).value);
  }

  async function searchFor(text: string): Promise<void> {
    typeInto(labelledInput("Name"), text);
    await searchSettles();
    await until(() => expect(document.body.textContent).not.toContain("Searching\u2026"));
  }

  async function pick(): Promise<void> {
    press("ArrowDown");
    press("Enter");
    await settle();
  }

  it("adds what is typed without anything the plan pays for, and saves it with the step only", async () => {
    const api = openStep(OnboardingCompetitorsStep, WRITTEN);

    await addCompetitor("Acme, Inc.");
    await addCompetitor("https://www.globex.example/about");
    expect(chosen()).toEqual(["Acme, Inc.", "globex.example"]);
    expect(byRole("status")).toContain("Added globex.example");
    await until(() => expect(document.activeElement).toBe(buttonNamed("Add competitor")));
    expect(api.paid()).toEqual([]);
    expect(onSaved).not.toHaveBeenCalled();

    click(buttonNamed("Remove globex.example"));
    expect(byRole("status")).toContain("Removed globex.example");
    await saveStep();
    expect(api.saves()).toEqual([{ competitors: [{ ...EMPTY, name: "Acme, Inc." }] }]);
    expect(api.paid()).toEqual([]);
  });

  it("searches once and looks up once for a picked company, and fills in the rest", async () => {
    const api = openStep(OnboardingCompetitorsStep, WRITTEN, paying());
    click(buttonNamed("Add competitor"));
    expect(document.activeElement).toBe(labelledInput("Name"));

    await searchFor("initech");
    expect(api.paid()).toEqual([SEARCH]);
    await pick();
    await until(() =>
      expect(fields()).toEqual([
        "Initech",
        "initech.example",
        "linkedin.com/company/initech",
        "@initechhq",
      ]),
    );
    expect(api.paid()).toEqual([SEARCH, DETAILS]);
    expect(byRole("listbox")).toEqual([]);
    await leaveDialog("Add");
    await saveStep();
    expect(api.saves()).toEqual([{ competitors: [INITECH] }]);
    expect(api.paid()).toEqual([SEARCH, DETAILS]);
  });

  it("asks nothing again for the same company", async () => {
    const api = openStep(OnboardingCompetitorsStep, WRITTEN, paying());

    for (const _time of [1, 2]) {
      click(buttonNamed("Add competitor"));
      await searchFor("initech");
      await pick();
      await leaveDialog("Cancel");
    }

    expect(api.paid()).toEqual([SEARCH, DETAILS]);
    expect(chosen()).toEqual([]);
  });

  it("shows found companies as text, with pictures of known hosts only", async () => {
    openStep(OnboardingCompetitorsStep, WRITTEN, paying());
    click(buttonNamed("Add competitor"));
    await searchFor("initech");

    expect(byRole("option")).toEqual([
      "InitechSigns for cafes",
      `IInitech ${HOSTILE}<a href='https://evil.example'>Free</a>`,
    ]);
    expect([...document.querySelectorAll("img")].map(({ src }) => src)).toEqual([
      "https://media.licdn.com/initech.png",
    ]);
    expect(document.querySelector("a[href*='evil']")).toBeNull();
    expect(byRole("status")).toContain("2 found on LinkedIn");
  });

  it("closes the results first, and then the dialog, on Escape", async () => {
    const api = openStep(OnboardingCompetitorsStep, WRITTEN, paying());
    click(buttonNamed("Add competitor"));
    await searchFor("initech");

    press("Escape");
    expect(byRole("listbox")).toEqual([]);
    expect(labelledInput("Name").value).toBe("initech");
    press("Escape");
    await settle(200);

    await until(() => expect(document.activeElement).toBe(buttonNamed("Add competitor")));
    expect(byRole("dialog")).toEqual([]);
    expect(chosen()).toEqual([]);
    expect(api.paid()).toEqual([SEARCH]);
  });

  it("lets a late answer fill only the fields that nobody typed in", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const api = openStep(OnboardingCompetitorsStep, WRITTEN, {
      ...paying(),
      [DETAILS]: () => new Promise((resolve) => (answer = resolve)),
    });
    click(buttonNamed("Add competitor"));
    await searchFor("initech");
    await pick();
    await until(() => expect(api.asks(DETAILS)).toBe(1));
    expect(labelledInput("Website").placeholder).toBe("Looking\u2026");
    expect(labelledInput("X").placeholder).toBe("Looking\u2026");
    typeInto(labelledInput("Website"), "initech.test");

    answer({ details: FOUND_DETAILS, status: "found" });
    await until(() =>
      expect(fields().slice(1)).toEqual([
        "initech.test",
        "linkedin.com/company/initech",
        "@initechhq",
      ]),
    );
    expect(document.activeElement).toBe(labelledInput("Website"));
  });

  it("does not let an answer change what was added before it came", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const api = openStep(OnboardingCompetitorsStep, WRITTEN, {
      ...paying(),
      [DETAILS]: () => new Promise((resolve) => (answer = resolve)),
    });
    click(buttonNamed("Add competitor"));
    await searchFor("initech");
    await pick();
    await until(() => expect(api.asks(DETAILS)).toBe(1));
    await leaveDialog("Add");
    answer({ details: FOUND_DETAILS, status: "found" });
    await settle();

    await saveStep();
    expect(api.saves()).toEqual([
      { competitors: [{ ...EMPTY, linkedinUrl: PAGE, name: "Initech" }] },
    ]);
  });

  it.each([
    [
      "finds nothing",
      { details: { ...EMPTY, name: undefined }, status: "found" },
      "No website or X account found.",
    ],
    [
      "is refused",
      { reason: "limit_reached", status: "refused" },
      "You've reached the search limit. You can fill in the rest yourself.",
    ],
    ["fails", undefined, "Search isn't working right now. You can fill in the rest yourself."],
  ])("says so when the lookup %s, and still adds the company", async (_case, answer, text) => {
    openStep(OnboardingCompetitorsStep, WRITTEN, {
      ...paying(),
      [DETAILS]: () => Promise.resolve(answer),
    });
    click(buttonNamed("Add competitor"));
    await searchFor("initech");
    await pick();
    await until(() => expect(byRole("status")).toContain(text));

    typeInto(labelledInput("X"), "@initech");
    await leaveDialog("Add");

    expect(chosen()).toEqual(["Initech"]);
  });

  it("still adds a name while the search is refused", async () => {
    openStep(OnboardingCompetitorsStep, WRITTEN, {
      [SEARCH]: () => Promise.resolve({ reason: "limit_reached", status: "refused" }),
    });
    click(buttonNamed("Add competitor"));
    await searchFor("initech");
    expect(byRole("status")).toContain(
      "You've reached the search limit. You can fill it in yourself.",
    );

    press("Enter");
    expect(byRole("dialog")).toHaveLength(1);
    await leaveDialog("Add");

    expect(chosen()).toEqual(["initech"]);
  });

  it("refuses a company that can't be added before it is looked up", async () => {
    const api = openStep(
      OnboardingCompetitorsStep,
      { ...WRITTEN, competitors: [{ ...INITECH, name: "Initech Group" }] },
      paying(),
    );
    click(buttonNamed("Add competitor"));
    await searchFor("initech");
    await pick();

    await until(() =>
      expect(document.body.textContent).toContain('You already have "Initech Group".'),
    );
    expect(api.paid()).toEqual([SEARCH]);
  });

  it("puts a pasted LinkedIn page in its field, and looks the company up once", async () => {
    const api = openStep(OnboardingCompetitorsStep, WRITTEN, paying());
    click(buttonNamed("Add competitor"));
    typeInto(labelledInput("Name"), "https://www.linkedin.com/company/Initech/about");
    expect(byRole("option")).toEqual(["Use https://www.linkedin.com/company/Initech/about"]);

    press("Enter");

    await until(() =>
      expect(fields().slice(0, 3)).toEqual([
        "initech",
        "initech.example",
        "linkedin.com/company/initech",
      ]),
    );
    expect(api.paid()).toEqual([DETAILS]);
  });

  it("edits a stored company without any search or lookup, and keeps its logo", async () => {
    const api = openStep(
      OnboardingCompetitorsStep,
      { ...WRITTEN, competitors: [GLOBEX, INITECH] },
      paying(),
    );
    click(buttonNamed("Edit Initech"));
    expect(byRole("dialog")[0]).toContain("Edit Initech");
    expect(document.querySelector("a[href='https://x.com/initechhq']")).not.toBeNull();
    act(() => labelledInput("Name").click());
    typeInto(labelledInput("X"), "https://x.com/InitechNews");
    await searchSettles();
    typeInto(labelledInput("Name"), "Initech Ltd");
    await leaveDialog("Save");

    expect(chosen()).toEqual(["Globex", "Initech Ltd"]);
    expect(byRole("status")).toContain("Changed Initech Ltd");
    await until(() => expect(document.activeElement).toBe(buttonNamed("Edit Initech Ltd")));
    expect(api.paid()).toEqual([]);

    await saveStep();
    expect(api.saves()).toEqual([
      { competitors: [GLOBEX, { ...INITECH, name: "Initech Ltd", xHandle: "InitechNews" }] },
    ]);
  });

  it("drops the logo with the website it belonged to, and looks no pasted page up in an edit", async () => {
    const api = openStep(
      OnboardingCompetitorsStep,
      { ...WRITTEN, competitors: [INITECH] },
      paying(),
    );
    click(buttonNamed("Edit Initech"));
    typeInto(labelledInput("Name"), "linkedin.com/company/hooli");
    press("Enter");
    typeInto(labelledInput("Website"), "hooli.example");
    await leaveDialog("Save");
    await saveStep();
    expect(api.saves()).toEqual([
      {
        competitors: [
          {
            ...INITECH,
            domain: "hooli.example",
            linkedinUrl: "https://linkedin.com/company/hooli",
            logoUrl: null,
            name: "hooli",
          },
        ],
      },
    ]);
    expect(api.paid()).toEqual([]);
  });

  it.each([
    ["Name", "linkedin.com/in/jane-doe", "Use the company's own website"],
    ["Name", "Globex Ltd", 'You already have "Globex".'],
    ["Name", "  ", "Enter the company's name"],
    ["Website", "fernstudio.example", "That's your own company."],
    ["Website", "not a website", "Use a website, such as acme.com"],
    ["LinkedIn", "linkedin.com/in/jane-doe", "Use a company page"],
    ["X", "globex.example/about", "Use a handle, such as @acme"],
  ])("explains at %s why %j can't be added, and keeps it", async (label, text, reason) => {
    const product = {
      ...WRITTEN,
      competitors: [GLOBEX],
      website: "https://fernstudio.example",
    };
    openStep(OnboardingCompetitorsStep, product);
    click(buttonNamed("Add competitor"));
    typeInto(labelledInput("Name"), "Rival");
    typeInto(labelledInput(label), text);

    await leaveDialog("Add");

    const field = labelledInput(label);
    expect(chosen()).toEqual(["Globex"]);
    expect(field.value).toBe(text);
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    const description = document.getElementById(field.getAttribute("aria-describedby") ?? "");
    expect(description?.textContent).toContain(reason);

    typeInto(field, "");
    expect(document.body.textContent).not.toContain(reason);
  });

  it("offers no seventh company, until one is removed", async () => {
    const names = ["A", "B", "C", "D", "E"];
    const competitors = names.map((name) => ({ ...EMPTY, name }));
    openStep(OnboardingCompetitorsStep, { ...WRITTEN, competitors });

    await addCompetitor("F");
    expect(chosen()).toEqual([...names, "F"]);
    expect(document.body.textContent).toContain("6 is the most you can add.");
    const button = buttonNamed("Add competitor");
    await until(() => expect(document.activeElement).toBe(button));
    expect(button.getAttribute("aria-disabled")).toBe("true");
    click(button);
    expect(byRole("dialog")).toEqual([]);

    click(buttonNamed("Remove F"));
    expect(document.activeElement).toBe(buttonNamed("Remove E"));
    expect(button.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("saves to the opened company, wherever an agent's changes moved it to", async () => {
    const product = { ...WRITTEN, competitors: [GLOBEX, INITECH] };
    const hooli = { ...EMPTY, name: "Hooli" };
    const api = openStep(OnboardingCompetitorsStep, product);
    click(buttonNamed("Edit Globex"));
    typeInto(labelledInput("X"), "@globex");

    await api.store({ ...product, competitors: [hooli, INITECH, GLOBEX] });
    expect(byRole("dialog")[0]).toContain("Edit Globex");
    await leaveDialog("Save");
    expect(chosen()).toEqual(["Hooli", "Initech", "Globex"]);
    await saveStep();
    expect(api.saves()).toEqual([
      { competitors: [hooli, INITECH, { ...GLOBEX, xHandle: "globex" }] },
    ]);
  });

  it("adds after what an agent added in the meantime, also when the opened one is gone", async () => {
    const product = { ...WRITTEN, competitors: [GLOBEX] };
    const api = openStep(OnboardingCompetitorsStep, product);
    click(buttonNamed("Add competitor"));
    typeInto(labelledInput("Name"), "Hooli");
    await api.store({ ...product, competitors: [GLOBEX, INITECH] });
    await leaveDialog("Add");
    expect(chosen()).toEqual(["Globex", "Initech", "Hooli"]);
    await saveStep();

    click(buttonNamed("Edit Globex"));
    await api.store({ ...product, competitors: [INITECH] });
    await leaveDialog("Save");

    expect(chosen()).toEqual(["Initech", "Globex"]);
  });

  it("moves the focus to the button when the last company is removed", () => {
    openStep(OnboardingCompetitorsStep, { ...WRITTEN, competitors: [GLOBEX] });

    click(buttonNamed("Remove Globex"));

    expect(document.activeElement).toBe(buttonNamed("Add competitor"));
  });

  it("asks for a page of a company that nothing else will find", async () => {
    const hint = "Add its LinkedIn or X so we can watch it";
    const competitors = [GLOBEX, { ...EMPTY, name: "Hooli" }];
    const product = { ...WRITTEN, competitors, onboardingStep: "competitors" } as const;
    openStep(OnboardingCompetitorsStep, product);

    click(buttonNamed(hint));
    expect(byRole("dialog")[0]).toContain("Edit Hooli");
    typeInto(labelledInput("X"), "hooli");
    await leaveDialog("Save");

    expect(() => buttonNamed(hint)).toThrow();
    expect(document.querySelector("a[href='https://x.com/hooli']")?.textContent).toBe("X:@hooli");
  });
});

describe("the logo of a competitor", () => {
  const LOGO = "GET logo";
  const STORED = "https://media.brand.dev/globex.png";
  const STORED_SVG = "https://media.brand.dev/globex.svg";
  const LOOKED_UP = "https://pbs.twimg.com/profile_images/7/globex_200x200.jpg";
  const WATCHED = { ...GLOBEX, xHandle: "globex" };
  const found = { [LOGO]: () => Promise.resolve({ logoUrl: LOOKED_UP, status: "found" }) };

  function withCompetitors(...competitors: ProductDto["competitors"]): ProductDto {
    return { ...WRITTEN, competitors };
  }

  function pictures(): string[] {
    return [...document.querySelectorAll("img")].map(({ src }) => src);
  }

  async function lookUpSettles(): Promise<void> {
    await settle(300);
    await settle();
  }

  it("is looked up for a competitor without one, by every address it has", async () => {
    const searches: string[] = [];
    const api = openStep(
      OnboardingCompetitorsStep,
      withCompetitors(WATCHED, { ...WATCHED, domain: null, name: "Nameless", xHandle: null }),
      {
        [LOGO]: (_body, search) => {
          searches.push(search.toString());
          return found[LOGO]();
        },
      },
    );
    expect(pictures()).toEqual([]);
    expect(document.body.textContent).toContain("GGlobex");

    await lookUpSettles();
    await until(() => expect(pictures()).toEqual([LOOKED_UP]));

    expect(searches).toEqual(["name=Globex&domain=globex.example&xHandle=globex"]);
    expect(api.saves()).toEqual([]);
  });

  it("is not looked up while the stored one loads, and is once that one is gone", async () => {
    const api = openStep(
      OnboardingCompetitorsStep,
      withCompetitors({ ...WATCHED, logoUrl: STORED }),
      found,
    );
    await lookUpSettles();
    expect(pictures()).toEqual([STORED]);
    expect(api.asks(LOGO)).toBe(0);

    act(() => void document.querySelector("img")?.dispatchEvent(new Event("error")));
    await lookUpSettles();
    await until(() => expect(pictures()).toEqual([LOOKED_UP]));

    act(() => void document.querySelector("img")?.dispatchEvent(new Event("error")));
    await lookUpSettles();
    expect(pictures()).toEqual([]);
    expect(api.asks(LOGO)).toBe(1);
  });

  it("is looked up instead of a stored SVG, which never shows, even once the other one is gone", async () => {
    const api = openStep(
      OnboardingCompetitorsStep,
      withCompetitors({ ...WATCHED, logoUrl: STORED_SVG }),
      found,
    );
    expect(pictures()).toEqual([]);

    await lookUpSettles();
    await until(() => expect(pictures()).toEqual([LOOKED_UP]));

    act(() => void document.querySelector("img")?.dispatchEvent(new Event("error")));
    await lookUpSettles();
    expect(pictures()).toEqual([]);
    expect(document.body.textContent).toContain("GGlobex");
    expect(api.asks(LOGO)).toBe(1);
  });

  it("is the letter instead of a stored SVG when nothing else is found", async () => {
    const api = openStep(
      OnboardingCompetitorsStep,
      withCompetitors({ ...WATCHED, logoUrl: STORED_SVG }),
      { [LOGO]: () => Promise.resolve({ logoUrl: null, status: "found" }) },
    );
    await lookUpSettles();

    await until(() => expect(api.asks(LOGO)).toBe(1));
    expect(pictures()).toEqual([]);
    expect(document.body.textContent).toContain("GGlobex");
  });

  it.each([
    ["nothing is found", { logoUrl: null, status: "found" }],
    ["it is refused", { reason: "limit_reached", status: "refused" }],
    ["it fails", undefined],
    ["it is on another host", { logoUrl: "https://evil.example/globex.png", status: "found" }],
  ])("stays the letter without a word when %s", async (_case, answer) => {
    const api = openStep(OnboardingCompetitorsStep, withCompetitors(WATCHED), {
      [LOGO]: () => Promise.resolve(answer),
    });
    const shown = document.body.textContent;

    await lookUpSettles();

    await until(() => expect(api.asks(LOGO)).toBe(1));
    expect(pictures()).toEqual([]);
    expect(document.body.textContent).toBe(shown);
  });

  it("is looked up in the review only once the row is opened", async () => {
    const api = openStep(ReviewStep, withCompetitors(WATCHED), found);
    await lookUpSettles();
    expect(api.asks(LOGO)).toBe(0);

    click(buttonNamed("CompetitorsGlobex"));

    await lookUpSettles();
    await until(() => expect(pictures()).toEqual([LOOKED_UP]));
  });
});

describe("the review step", () => {
  const CONFIRM = "Confirm and preview leads";
  const ROWS = "button[aria-expanded][aria-controls]";

  function row(name: string): HTMLButtonElement {
    const found = [...document.querySelectorAll<HTMLButtonElement>(ROWS)].find((button) =>
      button.textContent.startsWith(name),
    );

    if (found === undefined) {
      throw new Error(`No row "${name}"`);
    }

    return found;
  }

  function panelOf(name: string): HTMLElement | null {
    return document.getElementById(row(name).getAttribute("aria-controls") ?? "");
  }

  it("shows every choice, and opens one row without closing another", () => {
    openStep(ReviewStep, WRITTEN);
    const rows = [...document.querySelectorAll(ROWS)].map(({ textContent }) => textContent);

    expect(rows).toEqual([
      "Job titlesAll",
      "IndustriesAll",
      "LocationsAll",
      "Company typesAll",
      "Company sizesAll",
      "SkippedNone",
      "SignalsFunding",
      "Keywordscafe logo",
      "CompetitorsNone",
    ]);
    expect(row("Job titles").getAttribute("aria-expanded")).toBe("false");
    expect(panelOf("Job titles")?.hidden).toBe(true);

    click(row("Job titles"));
    click(row("Competitors"));
    expect(row("Job titles").getAttribute("aria-expanded")).toBe("true");
    expect(panelOf("Job titles")?.hidden).toBe(false);
    expect(panelOf("Competitors")?.hidden).toBe(false);

    click(row("Job titles"));
    expect(row("Job titles").getAttribute("aria-expanded")).toBe("false");
    expect(panelOf("Job titles")?.hidden).toBe(true);
  });

  it("saves the changes of several rows in one request, and nothing when none changed", async () => {
    const api = openStep(ReviewStep, WRITTEN);
    await saveStep(CONFIRM);
    expect(api.saves()).toEqual([]);

    click(row("Job titles"));
    typeInto(inputNamed("Add job title"), "Baker");
    click(row("Job titles"));
    click(row("Keywords"));
    click(buttonNamed("Remove cafe logo"));
    click(row("Company types"));
    click(buttonNamed("Startup"));
    await submit(CONFIRM);

    await until(() => expect(onSaved).toHaveBeenCalledTimes(2));
    expect(api.saves()).toEqual([
      { keywords: [], targetCompanyTypes: ["Startup"], targetTitles: ["Baker"] },
    ]);
    expect(row("Keywords").textContent).toBe("KeywordsNone");
  });

  it("opens the row of the keywords again when something typed there can't be added", async () => {
    const api = openStep(ReviewStep, WRITTEN);
    click(row("Keywords"));
    typeInto(inputNamed("Add keyword"), "?!");
    click(row("Keywords"));
    expect(panelOf("Keywords")?.hidden).toBe(true);

    await submit(CONFIRM);

    await until(() => expect(document.activeElement).toBe(inputNamed("Add keyword")));
    expect(panelOf("Keywords")?.hidden).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
    expect(api.saves()).toEqual([]);
    expect(inputNamed("Add keyword").value).toBe("?!");

    click(row("Keywords"));
    await submit(CONFIRM);
    await until(() => expect(panelOf("Keywords")?.hidden).toBe(false));

    typeInto(inputNamed("Add keyword"), "");
    expect(panelOf("Keywords")?.hidden).toBe(false);
    await saveStep(CONFIRM);
  });

  it("opens the row of the locations when there is no room for an agent's one too", async () => {
    const nineteen = targetLocations.slice(0, 19);
    const [mine = "", theirs = ""] = targetLocations.slice(19);
    const api = openStep(ReviewStep, { ...WRITTEN, targetLocations: nineteen });
    click(row("Locations"));
    click(buttonNamed("Add location"));
    typeInto(inputNamed("Search countries and regions"), mine);
    press("Enter");
    click(row("Locations"));

    api.editElsewhere({ targetLocations: [...nineteen, theirs] });
    await submit(CONFIRM);

    await until(() =>
      expect(panelOf("Locations")?.textContent).toContain(
        "Someone else added locations, and only 20 fit. Remove 1 to save.",
      ),
    );
    expect(panelOf("Locations")?.hidden).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
    expect(api.saves()).toEqual([]);
  });

  it("offers no second preview", async () => {
    openStep(ReviewStep, { ...WRITTEN, preview: "started" });

    await saveStep("Confirm and continue");
  });

  it("stays with everything that was changed when the save fails", async () => {
    const api = openStep(ReviewStep, WRITTEN, { [SAVE]: () => Promise.resolve(undefined) });
    click(row("Competitors"));
    await addCompetitor("Initech");

    await submit(CONFIRM);

    await until(() => expect(api.saves()).toHaveLength(1));
    await until(() => expect(buttonNamed(CONFIRM).disabled).toBe(false));
    expect(onSaved).not.toHaveBeenCalled();
    expect(row("Competitors").textContent).toBe("CompetitorsInitech");
    expect(chosen()).toContain("Initech");
  });
});
