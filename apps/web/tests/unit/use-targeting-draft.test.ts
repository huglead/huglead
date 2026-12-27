// @vitest-environment happy-dom
import { UpdateProductBodySchema } from "@huglead/shared/validators";
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTargetingDraft, type TargetingForm } from "../../src/hooks/useTargetingDraft";
import { mount, unmountAll } from "../support/dom";
import { createProductApi, ORGANIZATION_ID, useStoredProduct } from "../support/product-api";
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

let form: TargetingForm;

function Form() {
  form = useTargetingDraft({ organizationId: ORGANIZATION_ID, product: useStoredProduct() });
  return null;
}

function openForm(savesProduct: (body: unknown) => Promise<unknown>) {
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
    openForm(() => Promise.resolve(undefined));
    act(() => form.change({ keywords: ["cafe logo"] }));

    await act(() => expect(form.clear("keywords")).rejects.toThrow());

    expect(form.values.keywords).toEqual(["cafe logo"]);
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
});
