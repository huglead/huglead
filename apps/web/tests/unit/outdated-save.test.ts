// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import type { UpdateProductBody } from "@huglead/shared/validators";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Autosave } from "../../src/hooks/useAutosave";
import { useProductField } from "../../src/hooks/useProductField";
import { useTargetingDraft, type TargetingDraftForm } from "../../src/hooks/useTargetingDraft";
import { autosaveWait } from "../../src/lib/autosave";
import { productListMerges } from "../../src/lib/product-lists";
import { storedTargeting, type Targeting } from "../../src/lib/targeting-draft";
import { mount, unmountAll } from "../support/dom";
import {
  createProductApi,
  ORGANIZATION_ID,
  refusal,
  storeChanges,
  useStoredProduct,
} from "../support/product-api";
import { productFixture } from "../support/product-fixture";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

const MOST_TRIES = 4;
const SAVE_MS = 700;
const FAILED = "Couldn't save this.";
const FIELD = {
  failedText: FAILED,
  organizationId: ORGANIZATION_ID,
  page: { href: "/acme/settings/keywords", name: "Keywords" },
};

let form: TargetingDraftForm;
let industries: Autosave<Targeting["targetIndustries"]>;
let keywords: Autosave<string[]>;

interface FieldsProps {
  product: ProductDto;
}

function Fields({ product }: Readonly<FieldsProps>) {
  form = useTargetingDraft({ organizationId: ORGANIZATION_ID, product });
  keywords = useProductField<string[]>({
    ...FIELD,
    merge: productListMerges.keywords,
    product,
    read: (stored) => stored.keywords,
    toChanges: (value) => ({ keywords: value }),
    waitMs: autosaveWait.text,
  });
  industries = useProductField({
    ...FIELD,
    merge: productListMerges.targetIndustries,
    product,
    read: (stored) => storedTargeting(stored).targetIndustries,
    toChanges: (value) => ({ targetIndustries: value }),
    waitMs: autosaveWait.choice,
  });

  return null;
}

function Page() {
  const product = useStoredProduct();
  return product === null ? null : createElement(Fields, { product });
}

function openPage(product: Partial<ProductDto>, save = storeChanges, saveMs = 0) {
  const agentEdits: UpdateProductBody[] = [];
  const api = createProductApi(
    productFixture({ status: "ready", ...product }),
    {
      "GET product": (_body, _search, stored) => {
        agentEdits.splice(0, 1).forEach(api.editElsewhere);
        return Promise.resolve(stored);
      },
      "PATCH product": save,
    },
    saveMs,
  );
  mount(createElement(api.Provider, null, createElement(Page)));

  return {
    ...api,
    changeAfterNextReads: (...edits: UpdateProductBody[]) => agentEdits.push(...edits),
  };
}

function wait(ms: number): Promise<void> {
  return act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("a save that an agent's change got ahead of", () => {
  it("is merged and sent again by itself, and never shows as failed", async () => {
    const page = openPage({ keywords: ["logo"] });
    page.changeAfterNextReads({ keywords: ["logo", "agent"] }, { name: "Agent Inc" });

    act(() => keywords.change(["logo", "mine"]));
    await wait(autosaveWait.text);

    expect(page.saves()).toEqual([
      { keywords: ["logo", "mine"] },
      { keywords: ["logo", "agent", "mine"] },
      { keywords: ["logo", "agent", "mine"] },
    ]);
    expect(page.stored()).toMatchObject({
      keywords: ["logo", "agent", "mine"],
      name: "Agent Inc",
    });
    expect(keywords).toMatchObject({ error: null, status: "saved" });
  });

  it("is not sent again when the agent stored the same", async () => {
    const page = openPage({ keywords: ["logo"] });
    page.changeAfterNextReads({ keywords: ["logo", "same"] });

    act(() => keywords.change(["logo", "same"]));
    await wait(autosaveWait.text + time.ONE_MINUTE);

    expect(page.saves()).toHaveLength(1);
    expect(keywords).toMatchObject({ error: null, value: ["logo", "same"] });
  });

  it("does not replace what is typed while it is sent again", async () => {
    const page = openPage({ keywords: ["logo"] }, storeChanges, SAVE_MS);
    page.changeAfterNextReads({ keywords: ["logo", "agent"] });

    act(() => keywords.change(["logo", "men"]));
    act(() => keywords.flush());
    await wait(SAVE_MS / 2);
    act(() => keywords.change(["logo", "menu"]));
    await wait(2 * SAVE_MS);
    expect(page.stored()?.keywords).toEqual(["logo", "agent", "men"]);
    expect(keywords.value).toEqual(["logo", "menu"]);

    await wait(autosaveWait.text + SAVE_MS);
    expect(page.stored()?.keywords).toEqual(["logo", "agent", "menu"]);
  });

  it('keeps my pick when both of us narrow "All"', async () => {
    const page = openPage({ targetIndustries: [] });
    page.changeAfterNextReads({ targetIndustries: ["Legal"] });

    act(() => industries.change(["Design"]));
    await wait(autosaveWait.choice);

    expect(page.saves()).toHaveLength(2);
    expect(page.stored()?.targetIndustries).toEqual(["Design"]);
    expect(industries).toMatchObject({ error: null, value: ["Design"] });
  });

  it("moves on in onboarding with the entries of both", async () => {
    const page = openPage({ keywords: ["logo"], onboardingStep: "keywords" });
    page.changeAfterNextReads({ keywords: ["logo", "agent"] });

    act(() => form.change({ keywords: ["logo", "mine"] }));
    await act(() => expect(form.save(["keywords"])).resolves.toBe(true));

    expect(page.stored()?.keywords).toEqual(["logo", "agent", "mine"]);
    expect(form.isEdited).toBe(false);
  });
});

describe("a save that is refused every time", () => {
  it("fails after a few tries, keeps the edit, and is saved with Try again", async () => {
    let isOutdated = true;
    const page = openPage({ keywords: ["logo"] }, (body, search, stored) =>
      isOutdated
        ? Promise.resolve(refusal(errors.PRODUCT_CHANGED, httpStatus.PRECONDITION_FAILED))
        : storeChanges(body, search, stored),
    );

    act(() => keywords.change(["logo", "mine"]));
    await wait(autosaveWait.text + time.ONE_HOUR);
    expect(page.saves()).toHaveLength(MOST_TRIES);
    expect(keywords).toMatchObject({ error: FAILED, value: ["logo", "mine"] });

    isOutdated = false;
    act(() => keywords.retry?.());
    await wait(0);
    expect(page.stored()?.keywords).toEqual(["logo", "mine"]);
    expect(keywords).toMatchObject({ error: null, status: "saved" });
  });

  it("is not tried again for any other reason", async () => {
    const page = openPage({ keywords: ["logo"] }, () =>
      Promise.resolve(refusal(errors.PRODUCT_BUILDING, httpStatus.CONFLICT)),
    );

    act(() => keywords.change(["logo", "mine"]));
    await wait(autosaveWait.text + time.ONE_HOUR);

    expect(page.saves()).toHaveLength(1);
  });
});
