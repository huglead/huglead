// @vitest-environment happy-dom
import { UpdateProductBodySchema, type UpdateProductBody } from "@huglead/shared/validators";
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTargetingDraft, type TargetingDraftForm } from "../../src/hooks/useTargetingDraft";
import { targetingFields, type Targeting } from "../../src/lib/targeting-draft";
import { mount, unmountAll } from "../support/dom";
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

function rival(name: string) {
  return {
    domain: `${name.toLowerCase()}.example`,
    linkedinUrl: null,
    logoUrl: null,
    name,
    xHandle: null,
  };
}

const PRODUCT = productFixture({ status: "ready", targetTitles: ["Owner"] });

let form: TargetingDraftForm;

function Form() {
  form = useTargetingDraft({ organizationId: ORGANIZATION_ID, product: useStoredProduct() });
  return null;
}

function openForm(savesProduct: Parameters<typeof createProductApi>[1][string]) {
  const api = createProductApi(PRODUCT, { "PATCH product": savesProduct });
  mount(createElement(api.Provider, null, createElement(Form)));

  return api;
}

function saved(body: unknown): Promise<unknown> {
  return Promise.resolve({ ...PRODUCT, ...UpdateProductBodySchema.parse(body) });
}

afterEach(unmountAll);

describe("useTargetingDraft", () => {
  it("sends nothing when nothing changed", async () => {
    const api = openForm(saved);

    await act(() => expect(form.save(["targetTitles", "exclusions"])).resolves.toBe(true));

    expect(api.calls).toEqual([]);
  });

  it("sends nothing while a typed text cannot be added, and names the reason", async () => {
    const api = openForm(saved);
    const problem = { field: "keywords", text: "Use letters or numbers." };
    act(() => form.change({ targetTitles: ["Baker"] }));
    act(() => form.setTyped("keywords", "?!"));

    await act(() => expect(form.save(["targetTitles", "keywords"])).resolves.toBe(false));
    const first = form.problemOf("keywords");
    await act(() => expect(form.save(["targetTitles", "keywords"])).resolves.toBe(false));

    expect(api.calls).toEqual([]);
    expect(form.typed.keywords).toBe("?!");
    expect(first).toEqual(problem);
    expect(form.problemOf("keywords")).toEqual(problem);
    expect(form.problemOf("keywords")).not.toBe(first);
    expect(form.problemOf("exclusions")).toBeNull();
  });

  it.each([
    ["typing", () => form.setTyped("keywords", "")],
    ["a change", () => form.change({ keywords: ["cafe logo"] })],
    ["emptying the keywords", () => form.clear("keywords")],
  ])("takes the reason back after %s", async (_, change) => {
    openForm(saved);
    act(() => form.setTyped("keywords", "?!"));
    await act(() => form.save(["keywords"]));
    expect(form.problemOf("keywords")).not.toBeNull();

    await act(async () => change());

    expect(form.problemOf("keywords")).toBeNull();
  });

  it("sends the changes of one step, and keeps those of the others", async () => {
    const api = openForm(saved);

    act(() => form.change({ targetIndustries: ["Design"] }));
    act(() => form.setTyped("targetTitles", "Chef"));
    await act(() => form.save(["targetTitles"]));

    expect(api.calls).toEqual([
      { body: { targetTitles: ["Owner", "Chef"] }, name: "PATCH product" },
    ]);
    expect(form.values).toMatchObject({
      targetIndustries: ["Design"],
      targetTitles: ["Owner", "Chef"],
    });
    expect(form.typed.targetTitles).toBeUndefined();
  });

  it("keeps everything after a failed save, and sends it with the next one", async () => {
    const answers = [Promise.resolve(undefined), saved({ targetTitles: ["Baker", "Chef"] })];
    const api = openForm(() => answers.shift() ?? Promise.resolve(undefined));

    act(() => form.change({ targetTitles: ["Baker"] }));
    act(() => form.setTyped("targetTitles", "Chef"));
    await act(() => expect(form.save(["targetTitles"])).rejects.toThrow());

    expect(form.values.targetTitles).toEqual(["Baker"]);
    expect(form.typed.targetTitles).toBe("Chef");

    await act(() => form.save(["targetTitles"]));

    expect(api.calls.map(({ body }) => body)).toEqual([
      { targetTitles: ["Baker", "Chef"] },
      { targetTitles: ["Baker", "Chef"] },
    ]);
    expect(form.values.targetTitles).toEqual(["Baker", "Chef"]);
  });

  it("sends an edited competitor along with what an agent did to the others since", async () => {
    const [acme, globex, hooli] = [rival("Acme"), rival("Globex"), rival("Hooli")];
    const edited = { ...acme, xHandle: "acme" };
    const moved = { ...globex, linkedinUrl: "https://linkedin.com/company/globex" };
    const api = openForm(saved);
    await api.store({ ...PRODUCT, competitors: [acme, globex, hooli] });

    act(() => form.change({ competitors: [edited, globex, hooli] }));
    await api.store({ ...PRODUCT, competitors: [acme, moved, rival("Initech")] });
    expect(form.values.competitors).toEqual([edited, moved, rival("Initech")]);
    act(() => form.change({ competitors: [...form.values.competitors, rival("Umbrella")] }));
    await act(() => form.save(["competitors"]));

    expect(api.calls.map(({ body }) => body)).toEqual([
      { competitors: [edited, moved, rival("Initech"), rival("Umbrella")] },
    ]);
  });

  it.each([
    ["removed", []],
    ["renamed", [{ ...rival("Initrode"), domain: null }]],
    ["given a neighbour", [{ ...rival("Initech"), domain: null }, rival("Umbrella")]],
  ])("keeps what was %s while the competitors were being saved", async (_, later) => {
    const initech = { ...rival("Initech"), domain: null };
    const wanted = [rival("Acme"), ...later];
    let respond: () => void = () => {
      throw new Error("Nothing was sent");
    };
    const api = openForm(
      (body) => new Promise((resolve) => (respond = () => resolve(saved(body)))),
    );
    await api.store({ ...PRODUCT, competitors: [rival("Acme")] });
    act(() => form.change({ competitors: [rival("Acme"), initech] }));

    let saving = Promise.resolve(false);
    await act(async () => {
      saving = form.save(["competitors"]);
      await new Promise((resolve) => setTimeout(resolve));
    });
    act(() => form.change({ competitors: wanted }));
    expect(form.values.competitors).toEqual(wanted);
    await act(async () => {
      respond();
      await saving;
    });

    expect(form.values.competitors).toEqual(wanted);
    expect(form.isEdited).toBe(true);
  });

  it("shows an agent's competitor that had no room once there is room again", async () => {
    const five = ["One", "Two", "Three", "Four", "Five"].map(rival);
    const api = openForm(saved);
    await api.store({ ...PRODUCT, competitors: five });

    act(() => form.change({ competitors: [...five, rival("Mine")] }));
    await api.store({ ...PRODUCT, competitors: [...five, rival("Six")] });
    expect(form.values.competitors).toEqual([...five, rival("Mine")]);
    act(() => form.change({ competitors: five }));

    expect(form.values.competitors).toEqual([...five, rival("Six")]);
    expect(form.isEdited).toBe(false);
  });

  it("lets go of an edited competitor once an agent stored the same", async () => {
    const edited = { ...rival("Acme"), xHandle: "acme" };
    const api = openForm(saved);
    await api.store({ ...PRODUCT, competitors: [rival("Acme"), rival("Globex")] });

    act(() => form.change({ competitors: [edited, rival("Globex")] }));
    await api.store({ ...PRODUCT, competitors: [edited, rival("Hooli")] });
    await api.store({ ...PRODUCT, competitors: [rival("Acme")] });

    expect(form.isEdited).toBe(false);
    expect(form.values.competitors).toEqual([rival("Acme")]);
  });

  it("sends a field that is always saved, also when nothing was changed", async () => {
    const api = openForm(saved);

    await act(() => form.save(["trackedEvents"], ["trackedEvents"]));

    expect(api.calls).toEqual([{ body: { trackedEvents: [] }, name: "PATCH product" }]);
  });

  it("empties the keywords together with what was typed or added", async () => {
    const api = openForm(saved);
    await api.store({ ...PRODUCT, keywords: ["cafe sign"] });
    act(() => form.change({ keywords: ["cafe logo"], targetTitles: ["Chef"] }));
    act(() => form.setTyped("keywords", "shop sign"));

    await act(async () => {
      const cleared = form.clear("keywords");
      form.change({ keywords: ["cafe logo", "shop sign"] });
      await cleared;
    });

    expect(api.calls).toEqual([{ body: { keywords: [] }, name: "PATCH product" }]);
    expect(form.values).toMatchObject({ keywords: [], targetTitles: ["Chef"] });
    expect(form.typed.keywords).toBeUndefined();
  });

  it("keeps the keywords when emptying them fails", async () => {
    const api = openForm(() => Promise.resolve(undefined));
    await api.store({ ...PRODUCT, keywords: ["cafe sign"] });
    act(() => form.change({ keywords: ["cafe sign", "cafe logo"] }));

    await act(() => expect(form.clear("keywords")).rejects.toThrow());

    expect(form.values.keywords).toEqual(["cafe sign", "cafe logo"]);
  });

  it("drops the draft once another website is being read", async () => {
    const api = openForm(saved);
    act(() => form.change({ targetTitles: ["Baker"] }));
    act(() => form.setTyped("exclusions", "Students"));

    await api.store({ ...PRODUCT, status: "building", targetTitles: [] });
    await api.store({ ...PRODUCT, targetTitles: ["Lawyer"] });

    expect(form.values.targetTitles).toEqual(["Lawyer"]);
    expect(form.typed.exclusions).toBeUndefined();
  });

  it("keeps the draft on a settings page while an agent has a website read", async () => {
    const ready = { ...PRODUCT, onboardingStep: null };
    const api = openForm(storeChanges);
    await api.store(ready);
    act(() => form.change({ targetTitles: ["Owner", "Baker"] }));

    await api.store({ ...ready, status: "building" });

    expect(form.values.targetTitles).toEqual(["Owner", "Baker"]);
  });
});

describe("an agent who changes the same lists after the page last heard of them", () => {
  // Per list: what both know, and then what the person and the agent add.
  const LISTS: Record<keyof Targeting, [UpdateProductBody, UpdateProductBody, UpdateProductBody]> =
    {
      competitors: [
        { competitors: [rival("Globex")] },
        { competitors: [rival("Globex"), rival("Initech")] },
        { competitors: [rival("Globex"), rival("Hooli")] },
      ],
      exclusions: [
        { exclusions: ["Students"] },
        { exclusions: ["Students", "Acme"] },
        { exclusions: ["Students", "Agencies"] },
      ],
      keywords: [
        { keywords: ["cafe sign"] },
        { keywords: ["cafe sign", "menu"] },
        { keywords: ["cafe sign", "logo"] },
      ],
      targetCompanySizes: [
        { targetCompanySizes: ["1-10"] },
        { targetCompanySizes: ["1-10", "11-50"] },
        { targetCompanySizes: ["1-10", "51-200"] },
      ],
      targetCompanyTypes: [
        { targetCompanyTypes: ["Startup"] },
        { targetCompanyTypes: ["Startup", "Nonprofit"] },
        { targetCompanyTypes: ["Startup", "Government"] },
      ],
      targetIndustries: [
        { targetIndustries: ["Design"] },
        { targetIndustries: ["Design", "Legal"] },
        { targetIndustries: ["Design", "Education"] },
      ],
      targetLocations: [
        { targetLocations: ["Ireland"] },
        { targetLocations: ["Ireland", "France"] },
        { targetLocations: ["Ireland", "Spain"] },
      ],
      targetTitles: [
        { targetTitles: ["Owner"] },
        { targetTitles: ["Owner", "Baker"] },
        { targetTitles: ["Owner", "Chef"] },
      ],
      trackedEvents: [
        { trackedEvents: ["funding"] },
        { trackedEvents: ["funding", "job_change"] },
        { trackedEvents: ["funding", "job_opening"] },
      ],
    };

  async function openWith(start: UpdateProductBody) {
    const api = openForm(storeChanges);
    api.editElsewhere(start);
    await api.store(api.stored() ?? PRODUCT);
    return api;
  }

  it.each(targetingFields)("keeps the entry of both in %s on Continue", async (field) => {
    const [start, mine, theirs] = LISTS[field];
    const api = await openWith(start);

    act(() => form.change(mine));
    api.editElsewhere(theirs);
    await act(() => expect(form.save([field])).resolves.toBe(true));

    const both = [...(theirs[field] ?? []), ...(mine[field] ?? []).slice(1)];
    expect(api.stored()?.[field]).toHaveLength(3);
    expect(api.stored()?.[field]).toEqual(expect.arrayContaining(both));
    expect(form.values[field]).toEqual(expect.arrayContaining(both));
    expect(form.isEdited).toBe(false);
  });

  it("keeps the agent's signal on a step that is always saved", async () => {
    const api = await openWith({ trackedEvents: ["funding"] });

    api.editElsewhere({ trackedEvents: ["funding", "job_opening"] });
    await act(() => form.save(["trackedEvents"], ["trackedEvents"]));

    expect(api.stored()?.trackedEvents).toEqual(["funding", "job_opening"]);
  });

  it("sends nothing when the agent stored the same", async () => {
    const api = await openWith({ keywords: ["cafe sign"] });

    act(() => form.change({ keywords: ["cafe sign", "menu"] }));
    api.editElsewhere({ keywords: ["cafe sign", "menu"] });
    await act(() => expect(form.save(["keywords"])).resolves.toBe(true));

    expect(api.saves()).toEqual([]);
  });

  it('never makes "All" of two narrow lists, and keeps what the agent added over it', async () => {
    const api = await openWith({
      targetIndustries: ["Design", "Legal"],
      targetLocations: ["Ireland"],
    });

    act(() => form.change({ targetIndustries: ["Design"], targetLocations: [] }));
    api.editElsewhere({ targetIndustries: ["Legal"], targetLocations: ["Ireland", "Spain"] });
    await act(() => form.save(["targetIndustries", "targetLocations"]));

    expect(api.stored()).toMatchObject({
      targetIndustries: ["Design"],
      targetLocations: ["Spain"],
    });
  });

  describe("when the person replaces the only industry, and picks the new one during a save", () => {
    async function pickDuringSave(theirs: UpdateProductBody) {
      const api = await openWith({ targetIndustries: ["Design"] });
      act(() => form.change({ targetIndustries: [] }));
      api.editElsewhere(theirs);

      await act(async () => {
        const saving = form.save(["targetIndustries"]);
        form.change({ targetIndustries: ["Education"] });
        await saving;
      });

      return api;
    }

    it("keeps what the agent had added before it", async () => {
      const api = await pickDuringSave({ targetIndustries: ["Design", "Legal"] });
      expect(api.stored()?.targetIndustries).toEqual(["Legal"]);
      expect(form.values.targetIndustries).toEqual(["Legal", "Education"]);

      await act(() => form.save(["targetIndustries"]));

      expect(api.stored()?.targetIndustries).toEqual(["Education", "Legal"]);
    });

    it("keeps only the person's when the agent chose from the All that was saved", async () => {
      const api = await pickDuringSave({ targetIndustries: ["Design"] });
      expect(api.stored()?.targetIndustries).toEqual([]);

      api.editElsewhere({ targetIndustries: ["Legal"] });
      await act(() => form.save(["targetIndustries"]));

      expect(api.stored()?.targetIndustries).toEqual(["Education"]);
    });
  });

  it.each([
    ["keywords", "keywords", 10],
    ["exclusions", "companies or words", 50],
    ["targetTitles", "job titles", 10],
  ] as const)(
    "does not save %s that have no room for both, and says why",
    async (field, name, max) => {
      const start = Array.from({ length: max - 1 }, (_item, index) => `entry ${String(index)}`);
      const api = await openWith({ [field]: start });

      act(() => form.change({ [field]: [...start, "mine"] }));
      api.editElsewhere({ [field]: [...start, "theirs"] });
      await act(() => expect(form.save([field])).resolves.toBe(false));

      expect(form.problemOf(field)).toEqual({
        field,
        text: `Someone else added ${name}, and only ${String(max)} fit. Remove 1 to save.`,
      });
      expect(form.values[field]).toEqual([...start, "mine"]);
      expect(api.saves()).toEqual([]);

      act(() => form.change({ [field]: [...start.slice(1), "mine"] }));
      expect(form.problemOf(field)).toBeNull();
      await act(() => expect(form.save([field])).resolves.toBe(true));
      expect(api.stored()?.[field]).toEqual([...start.slice(1), "theirs", "mine"]);
    },
  );

  it("does not drop a typed keyword that finds no room any more", async () => {
    const nine = Array.from({ length: 9 }, (_item, index) => `entry ${String(index)}`);
    const api = await openWith({ keywords: nine });

    act(() => form.setTyped("keywords", "typed"));
    api.editElsewhere({ keywords: [...nine, "theirs"] });
    await act(() => expect(form.save(["keywords"])).resolves.toBe(false));

    expect(form.problemOf("keywords")?.text).toBe(
      "10 is the most you can add. Remove one to add another.",
    );
    expect(form.typed.keywords).toBe("typed");
    expect(api.saves()).toEqual([]);
  });

  it("empties only the keywords that the person saw", async () => {
    const api = await openWith({ keywords: ["cafe sign"] });

    api.editElsewhere({ keywords: ["cafe sign", "logo"] });
    await act(() => form.clear("keywords"));

    expect(api.stored()?.keywords).toEqual(["logo"]);
  });
});
