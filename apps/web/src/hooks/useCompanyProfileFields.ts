"use client";

import { routes } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import { autosaveWait } from "../lib/autosave";
import { CompanyProfileFormSchema } from "../lib/company-profile-form";
import { productListMerges } from "../lib/product-lists";
import type { DraftedFields } from "../lib/profile-draft";
import { useActiveOrganization } from "../providers/ActiveOrganizationProvider";
import { checkWithSchema, type Autosave } from "./useAutosave";
import { useProductField } from "./useProductField";

type DraftedFieldSavers = {
  readonly [Field in keyof DraftedFields]: Autosave<DraftedFields[Field]>;
};

interface CompanyProfileFieldSavers {
  drafted: DraftedFieldSavers;
  name: Autosave<string>;
}

const { description, industry, keyFeatures, name, socialProof } = CompanyProfileFormSchema.shape;

export function useCompanyProfileFields(
  organizationId: string,
  product: ProductDto,
): CompanyProfileFieldSavers {
  const { slug } = useActiveOrganization();
  const shared = {
    failedText: "Couldn't save this.",
    organizationId,
    page: { href: routes.organizationProfile(slug), name: "Company profile" },
    product,
  };

  return {
    drafted: {
      description: useProductField<string>({
        ...shared,
        // The first description starts the paid build of the whole profile and its searches. While
        // that runs, another one is refused, or starts it again when it is stuck.
        isHeld: product.status === "needs_description" || product.status === "building",
        read: (stored) => stored.description ?? "",
        toChanges: (text) => ({ description: text || null }),
        validate: (typed) => checkWithSchema(description, typed),
        waitMs: autosaveWait.text,
      }),
      industry: useProductField<string>({
        ...shared,
        read: (stored) => stored.industry ?? "",
        toChanges: (chosen) => ({ industry: chosen || null }),
        validate: (chosen) => checkWithSchema(industry, chosen),
        waitMs: autosaveWait.choice,
      }),
      keyFeatures: useProductField<string[]>({
        ...shared,
        merge: productListMerges.keyFeatures,
        read: (stored) => stored.keyFeatures,
        toChanges: (items) => ({ keyFeatures: items }),
        validate: (typed) => checkWithSchema(keyFeatures, typed),
        waitMs: autosaveWait.text,
      }),
      socialProof: useProductField<string[]>({
        ...shared,
        merge: productListMerges.socialProof,
        read: (stored) => stored.socialProof,
        toChanges: (items) => ({ socialProof: items }),
        validate: (typed) => checkWithSchema(socialProof, typed),
        waitMs: autosaveWait.text,
      }),
    },
    name: useProductField<string>({
      ...shared,
      read: (stored) => stored.name,
      toChanges: (text) => ({ name: text }),
      validate: (typed) => checkWithSchema(name, typed),
      waitMs: autosaveWait.text,
    }),
  };
}
