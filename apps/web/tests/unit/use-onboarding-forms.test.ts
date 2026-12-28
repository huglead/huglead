// @vitest-environment happy-dom
import type { ProductDto } from "@huglead/shared/dtos";
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOnboardingForms, type OnboardingForms } from "../../src/hooks/useOnboardingForms";
import { mount, unmountAll } from "../support/dom";
import { createProductApi, ORGANIZATION_ID, useStoredProduct } from "../support/product-api";
import { productFixture } from "../support/product-fixture";

const PRODUCT = productFixture({
  description: "Reminds late payers",
  industry: "Software",
  keyFeatures: ["Automatic reminders"],
  name: "Acme",
  onboardingStep: "profile",
  status: "ready",
});

let forms: OnboardingForms;

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

function Screen() {
  forms = useOnboardingForms({ organizationId: ORGANIZATION_ID, product: useStoredProduct() });
  return null;
}

function openForms(product: ProductDto | null = PRODUCT) {
  const api = createProductApi(product, {});
  mount(createElement(api.Provider, null, createElement(Screen)));

  return api;
}

function typeDescription(description: string): void {
  act(() => {
    forms.profile.form.register("description");
    forms.profile.form.setValue("description", description, { shouldDirty: true });
  });
}

function typeCompanyHandle(handle: string): void {
  act(() => {
    forms.accounts.form.register("companyXHandle");
    forms.accounts.form.setValue("companyXHandle", handle, { shouldDirty: true });
  });
}

afterEach(unmountAll);

describe("useOnboardingForms", () => {
  it("shows what an agent stored, and keeps what the person is typing", async () => {
    const api = openForms();
    expect(forms.profile.isEdited).toBe(false);
    typeDescription("Reminds late payers kindly");

    await api.store({ ...PRODUCT, description: "Chases invoices", industry: "Finance" });

    expect(forms.profile.form.getValues()).toMatchObject({
      description: "Reminds late payers kindly",
      industry: "Finance",
    });
    expect(forms.profile.isEdited).toBe(true);
    expect(forms.goals.isEdited).toBe(false);
  });

  it("takes over what was stored once the person saved", async () => {
    const api = openForms();
    typeDescription("  Reminds late payers kindly ");
    await api.store({ ...PRODUCT, description: "Reminds late payers kindly" });

    act(() => forms.profile.takeSaved());
    expect(forms.profile.form.getValues("description")).toBe("Reminds late payers kindly");
    expect(forms.profile.isEdited).toBe(false);

    await api.store({ ...PRODUCT, description: "Chases invoices" });
    expect(forms.profile.form.getValues("description")).toBe("Chases invoices");
  });

  it("counts an edit from what was stored before it, until exactly the edit is stored", async () => {
    const api = openForms();
    typeDescription("Reminds late payers kindly");

    await api.store({ ...PRODUCT, description: "Chases invoices", industry: "Finance" });
    expect(forms.profile.before.current).toMatchObject({
      description: "Reminds late payers",
      industry: "Finance",
    });

    await api.store({ ...PRODUCT, description: "Reminds late payers kindly" });
    typeDescription("Reminds late payers");
    expect(forms.profile.before.current.description).toBe("Reminds late payers kindly");
  });

  it("starts empty before anything is stored", () => {
    openForms(null);

    expect(forms.accounts.form.getValues()).toEqual({
      companyLinkedinUrl: "",
      companyXHandle: "",
      personalLinkedinUrl: "",
      personalXHandle: "",
    });
  });

  it("drops what was typed about a company whose website is replaced", async () => {
    const api = openForms();
    typeDescription("Reminds late payers kindly");
    typeCompanyHandle("late_payers");
    expect(forms.accounts.isEdited).toBe(true);

    await api.store({ ...PRODUCT, description: null, industry: null, status: "building" });
    await api.store({
      ...PRODUCT,
      description: "We draw logos",
      name: "Fern & Co",
      ownAccounts: { ...PRODUCT.ownAccounts, companyXHandle: "fern" },
    });

    expect(forms.profile.form.getValues()).toMatchObject({
      description: "We draw logos",
      name: "Fern & Co",
    });
    expect(forms.profile.isEdited).toBe(false);
    expect(forms.accounts.form.getValues("companyXHandle")).toBe("fern");
    expect(forms.accounts.isEdited).toBe(false);
  });
});
