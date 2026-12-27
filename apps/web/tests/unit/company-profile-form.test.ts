import { industries, productLimits } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import { UpdateProductBodySchema } from "@huglead/shared/validators";
import { describe, expect, it } from "vitest";
import {
  CompanyProfileFormSchema,
  industryOptions,
  toCompanyProfileFormValues,
  websiteHost,
  type CompanyProfileFormValues,
} from "../../src/lib/company-profile-form";
import { productFixture } from "../support/product-fixture";

const FILLED: CompanyProfileFormValues = {
  name: "Acme",
  industry: "Software",
  description: "Reminds late payers",
  keyFeatures: ["Automatic reminders", "  "],
  socialProof: [""],
};

function problems(values: CompanyProfileFormValues): string[] {
  const { error } = CompanyProfileFormSchema.safeParse(values);
  return (error?.issues ?? []).map(({ path }) => path.join("."));
}

function nameShownFor(product: Partial<ProductDto>): string {
  return toCompanyProfileFormValues(productFixture(product)).name;
}

describe("CompanyProfileFormSchema", () => {
  it("drops blank rows, and says nothing about the accounts", () => {
    const update = CompanyProfileFormSchema.parse(FILLED);

    expect(update).toEqual({
      name: "Acme",
      industry: "Software",
      description: "Reminds late payers",
      keyFeatures: ["Automatic reminders"],
      socialProof: [],
    });
    expect(UpdateProductBodySchema.parse(update)).toEqual(update);
  });

  it("asks for the name, the industry, the description and one key feature", () => {
    expect(problems(toCompanyProfileFormValues(null)).toSorted()).toEqual([
      "description",
      "industry",
      "keyFeatures",
      "name",
    ]);
  });

  it("takes no more rows than the api does", () => {
    const { MAX_ITEMS } = productLimits.keyFeatures;
    const keyFeatures = Array.from({ length: MAX_ITEMS + 1 }, (_row, index) => `Row ${index}`);

    expect(problems({ ...FILLED, keyFeatures })).toEqual(["keyFeatures"]);
    expect(problems({ ...FILLED, keyFeatures: keyFeatures.slice(1) })).toEqual([]);
  });
});

describe("toCompanyProfileFormValues", () => {
  it("shows what is saved", () => {
    const product = productFixture({
      name: "Acme",
      industry: "Software",
      description: "Reminds late payers",
      keyFeatures: ["Automatic reminders"],
    });

    expect(toCompanyProfileFormValues(product)).toEqual({
      name: "Acme",
      industry: "Software",
      description: "Reminds late payers",
      keyFeatures: ["Automatic reminders"],
      socialProof: [],
    });
  });

  it("asks for the name while the product only has its website's", () => {
    expect(nameShownFor({ name: "acme.example", website: "https://www.acme.example" })).toBe("");
    expect(nameShownFor({ name: "Acme", website: "https://acme.example" })).toBe("Acme");
    expect(nameShownFor({ name: "acme.example", website: null })).toBe("acme.example");
  });
});

describe("websiteHost", () => {
  it("shows a website the way people say it", () => {
    expect(websiteHost("https://www.acme.example/en")).toBe("acme.example");
  });
});

describe("industryOptions", () => {
  it("keeps a saved industry that is not on the list", () => {
    const values = (current: string) => industryOptions(current).map(({ value }) => value);

    expect(values("")).toEqual(industries);
    expect(values("Software")).toEqual(industries);
    expect(values("Falconry")).toEqual(["Falconry", ...industries]);
  });
});
