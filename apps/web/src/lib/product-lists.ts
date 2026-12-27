import {
  companySizes,
  companyTypes,
  industries,
  productLimits,
  targetLocations,
} from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import type { UpdateProductBody } from "@huglead/shared/validators";
import type { Edit, Merge } from "./autosave";
import { buyingEvents } from "./buying-moments";
import { mergedCompetitors } from "./competitor-merge";
import { textListMerge } from "./list-merge";

type ProductListField = Extract<
  {
    [Field in keyof ProductDto]: ProductDto[Field] extends readonly unknown[] ? Field : never;
  }[keyof ProductDto],
  keyof UpdateProductBody
>;

type ProductLists = Required<Pick<UpdateProductBody, ProductListField>>;

// How each list of the product is merged when several editors change it.
export const productListMerges: Readonly<{
  [Field in ProductListField]: Merge<ProductLists[Field]>;
}> = {
  competitors: (edit) => ({ ok: true, value: mergedCompetitors(edit) }),
  exclusions: textListMerge({
    itemsName: "companies or words",
    maxItems: productLimits.exclusions.MAX_ITEMS,
  }),
  keyFeatures: textListMerge({
    isKeptFilled: true,
    itemsName: "key features",
    maxItems: productLimits.keyFeatures.MAX_ITEMS,
  }),
  keywords: textListMerge({ itemsName: "keywords", maxItems: productLimits.keywords.MAX_ITEMS }),
  painPoints: textListMerge({
    itemsName: "pain points",
    maxItems: productLimits.painPoints.MAX_ITEMS,
  }),
  socialProof: textListMerge({
    itemsName: "social proof",
    maxItems: productLimits.socialProof.MAX_ITEMS,
  }),
  targetCompanySizes: textListMerge({
    itemsName: "company sizes",
    maxItems: companySizes.length,
    options: companySizes,
  }),
  targetCompanyTypes: textListMerge({
    itemsName: "company types",
    maxItems: companyTypes.length,
    options: companyTypes,
  }),
  targetIndustries: textListMerge({
    itemsName: "industries",
    maxItems: productLimits.targetIndustries.MAX_ITEMS,
    options: industries,
  }),
  targetLocations: textListMerge({
    itemsName: "locations",
    maxItems: productLimits.targetLocations.MAX_ITEMS,
    options: targetLocations,
  }),
  // The engine picks its own titles when there are none, so an empty list widens the searches.
  targetTitles: textListMerge({
    isKeptFilled: true,
    itemsName: "job titles",
    maxItems: productLimits.targetTitles.MAX_ITEMS,
  }),
  trackedEvents: textListMerge({ itemsName: "signals", maxItems: buyingEvents.length }),
};

export type WrittenList = "keyFeatures" | "painPoints" | "socialProof";

export type WrittenLists<Field extends WrittenList> = Readonly<Record<Field, string[]>>;

export interface ListProblem<Field extends WrittenList> {
  field: Field;
  text: string;
}

interface MergedLists<Field extends WrittenList> {
  lists: Partial<Record<Field, string[]>>;
  problems: ListProblem<Field>[];
}

// The lists that a form saves together, each merged by itself.
export function mergedWrittenLists<Field extends WrittenList>(
  fields: readonly Field[],
  { before, mine, theirs }: Omit<Edit<WrittenLists<Field>>, "storedBefore">,
): MergedLists<Field> {
  const lists: MergedLists<Field>["lists"] = {};
  const problems: ListProblem<Field>[] = [];

  for (const field of fields) {
    const merged = productListMerges[field]({
      before: before[field],
      mine: mine[field],
      storedBefore: before[field],
      theirs: theirs[field],
    });

    if (merged.ok) {
      lists[field] = merged.value;
    } else {
      problems.push({ field, text: merged.error });
    }
  }

  return { lists, problems };
}
