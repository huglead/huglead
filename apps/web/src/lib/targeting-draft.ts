import {
  companySizes,
  companyTypes,
  industries,
  productLimits,
  targetLocations,
} from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import type { UpdateProductBody } from "@huglead/shared/validators";
import type { Merge } from "./autosave";
import { buyingEvents } from "./buying-moments";
import { withoutCutOff } from "./competitor-merge";
import { productListMerges } from "./product-lists";
import { addTypedValues, withTypedValues, type ValueLimits } from "./typed-values";

export const targetFields = [
  "targetTitles",
  "targetIndustries",
  "targetLocations",
  "targetCompanyTypes",
  "targetCompanySizes",
] as const;

export const targetingFields = [
  ...targetFields,
  "exclusions",
  "trackedEvents",
  "keywords",
  "competitors",
] as const;

export type TargetingField = (typeof targetingFields)[number];

export type Targeting = Required<Pick<UpdateProductBody, TargetingField>>;

export type TargetingChanges = Partial<Targeting>;

type StoredTargeting = Partial<Pick<ProductDto, TargetingField>>;

export const typedFieldLimits = {
  exclusions: { ...productLimits.exclusions, hasCompanyNames: true },
  keywords: productLimits.keywords,
  targetTitles: productLimits.targetTitles,
} as const satisfies Partial<Record<TargetingField, ValueLimits>>;

const listMerges: Readonly<{ [Field in TargetingField]: Merge<Targeting[Field]> }> =
  productListMerges;

const typedFields = ["exclusions", "keywords", "targetTitles"] as const;

export type TypedField = (typeof typedFields)[number];

interface DraftedLists {
  // The stored lists as the person saw them when they changed their own.
  before: Readonly<TargetingChanges>;
  // What was stored then, for a list changed during a save that stored more than the person saw.
  storedBefore: Readonly<TargetingChanges>;
  values: Readonly<TargetingChanges>;
}

interface DraftedList<List> {
  list: List;
  problem: string | null;
}

export interface TargetingDraft extends DraftedLists {
  replaced?: Readonly<DraftedLists>;
  typed: Readonly<Partial<Record<TypedField, string>>>;
}

export interface TargetingProblem {
  field: TargetingField;
  text: string;
}

export const EMPTY_TARGETING_DRAFT: TargetingDraft = {
  before: {},
  storedBefore: {},
  typed: {},
  values: {},
};

function known<Choice extends string>(
  options: readonly Choice[],
  stored: readonly string[] | undefined,
): Choice[] {
  const wanted = new Set(stored);
  return options.filter((option) => wanted.has(option));
}

export function storedTargeting(product: StoredTargeting | null): Targeting {
  return {
    targetTitles: product?.targetTitles ?? [],
    targetIndustries: known(industries, product?.targetIndustries),
    targetLocations: known(targetLocations, product?.targetLocations),
    targetCompanyTypes: known(companyTypes, product?.targetCompanyTypes),
    targetCompanySizes: known(companySizes, product?.targetCompanySizes),
    exclusions: product?.exclusions ?? [],
    trackedEvents: known(buyingEvents, product?.trackedEvents),
    keywords: product?.keywords ?? [],
    competitors: product?.competitors ?? [],
  };
}

export function hasTargets(targeting: TargetingChanges): boolean {
  return targetFields.some((field) => (targeting[field] ?? []).length > 0);
}

// The person's change of one list on top of `theirs`, or only their own list, with the reason,
// when that is too much.
function draftedList<Field extends TargetingField>(
  field: Field,
  theirs: Targeting[Field],
  { before: seen, storedBefore, values }: DraftedLists,
): DraftedList<Targeting[Field]> {
  const mine: Targeting[Field] | undefined = values[field];

  if (mine === undefined) {
    return { list: theirs, problem: null };
  }

  const before = seen[field] ?? theirs;
  const merged = listMerges[field]({
    before,
    mine,
    storedBefore: storedBefore[field] ?? before,
    theirs,
  });

  return merged.ok ? { list: merged.value, problem: null } : { list: mine, problem: merged.error };
}

export function draftedTargeting(stored: Targeting, draft: DraftedLists): Targeting {
  const shown = <Field extends TargetingField>(field: Field): Targeting[Field] =>
    draftedList(field, stored[field], draft).list;

  return {
    targetTitles: shown("targetTitles"),
    targetIndustries: shown("targetIndustries"),
    targetLocations: shown("targetLocations"),
    targetCompanyTypes: shown("targetCompanyTypes"),
    targetCompanySizes: shown("targetCompanySizes"),
    exclusions: shown("exclusions"),
    trackedEvents: shown("trackedEvents"),
    keywords: shown("keywords"),
    competitors: shown("competitors"),
  };
}

function withTyped(targeting: Targeting, { typed }: TargetingDraft): Targeting {
  const { exclusions, keywords, targetTitles } = typedFieldLimits;

  return {
    ...targeting,
    exclusions: withTypedValues(targeting.exclusions, typed.exclusions ?? "", exclusions),
    keywords: withTypedValues(targeting.keywords, typed.keywords ?? "", keywords),
    targetTitles: withTypedValues(targeting.targetTitles, typed.targetTitles ?? "", targetTitles),
  };
}

function isSame(left: readonly unknown[], right: readonly unknown[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function targetingChanges(
  product: ProductDto | null,
  draft: TargetingDraft,
  fields: readonly TargetingField[],
  alwaysSaved: readonly TargetingField[] = [],
): TargetingChanges | null {
  const stored = storedTargeting(product);
  const wanted = withTyped(draftedTargeting(stored, draft), draft);
  const changed = new Set(
    fields.filter((field) => alwaysSaved.includes(field) || !isSame(wanted[field], stored[field])),
  );
  const changes: TargetingChanges = { ...wanted };

  for (const field of targetingFields) {
    if (!changed.has(field)) {
      changes[field] = undefined;
    }
  }

  return changed.size === 0 ? null : changes;
}

function isTypedField(field: TargetingField): field is TypedField {
  return typedFields.some((typedField) => typedField === field);
}

export function hasTypedText(
  { typed }: TargetingDraft,
  fields: readonly TargetingField[],
): boolean {
  return fields.some((field) => isTypedField(field) && (typed[field] ?? "").trim() !== "");
}

function problemOf(field: TypedField, text: string, targeting: Targeting): string | null {
  const { notice, rest } = addTypedValues(targeting[field], text, typedFieldLimits[field]);
  return rest === "" ? null : notice;
}

// Why the fields can't be saved as they are.
export function targetingProblem(
  product: ProductDto | null,
  draft: TargetingDraft,
  fields: readonly TargetingField[],
): TargetingProblem | null {
  const stored = storedTargeting(product);
  const targeting = draftedTargeting(stored, draft);

  for (const field of fields) {
    const text =
      draftedList(field, stored[field], draft).problem ??
      (isTypedField(field) ? problemOf(field, draft.typed[field] ?? "", targeting) : null);

    if (text !== null) {
      return { field, text };
    }
  }

  return null;
}

function seenCompetitors(
  { competitors }: Targeting,
  { before, values }: DraftedLists,
): Targeting["competitors"] {
  return values.competitors === undefined
    ? competitors
    : withoutCutOff({
        before: before.competitors ?? competitors,
        mine: values.competitors,
        theirs: competitors,
      });
}

export function withChanges(
  { replaced, ...draft }: TargetingDraft,
  changes: TargetingChanges,
  stored: Targeting,
): TargetingDraft {
  const values = { ...draft.values, ...changes };
  const before: TargetingChanges = { ...draft.before };
  const storedBefore: TargetingChanges = { ...draft.storedBefore };

  // What found no room is not on the person's screen, and must not pass for something they removed.
  const see = <Field extends TargetingField>(field: Field) => {
    if (draftedList(field, stored[field], draft).problem === null) {
      before[field] = stored[field];
      storedBefore[field] = undefined;
    }
  };

  targetingFields.filter((field) => changes[field] !== undefined).forEach(see);

  if (changes.competitors !== undefined) {
    before.competitors = seenCompetitors(stored, draft);
  }

  return {
    ...draft,
    before,
    ...(replaced !== undefined && hasTargets(values) ? { replaced } : {}),
    storedBefore,
    values,
  };
}

function targetsOf({
  targetCompanySizes,
  targetCompanyTypes,
  targetIndustries,
  targetLocations,
  targetTitles,
}: TargetingChanges): TargetingChanges {
  return {
    targetTitles,
    targetIndustries,
    targetLocations,
    targetCompanyTypes,
    targetCompanySizes,
  };
}

export function withSuggestion(
  draft: TargetingDraft,
  targets: TargetingChanges,
  stored: Targeting,
): TargetingDraft {
  return {
    ...withChanges(draft, targets, stored),
    replaced: {
      before: targetsOf(draft.before),
      storedBefore: targetsOf(draft.storedBefore),
      values: targetsOf(draft.values),
    },
  };
}

export function withoutSuggestion({ replaced, ...draft }: TargetingDraft): TargetingDraft {
  return {
    ...draft,
    before: { ...draft.before, ...replaced?.before },
    storedBefore: { ...draft.storedBefore, ...replaced?.storedBefore },
    values: { ...draft.values, ...replaced?.values },
  };
}

function withoutLists(
  draft: TargetingDraft,
  fields: readonly TargetingField[],
): { before: TargetingChanges; values: TargetingChanges } {
  const before: TargetingChanges = { ...draft.before };
  const values: TargetingChanges = { ...draft.values };

  for (const field of fields) {
    before[field] = undefined;
    values[field] = undefined;
  }

  return { before, values };
}

export function withoutUnchanged(draft: TargetingDraft, stored: Targeting): TargetingDraft {
  const drafted = draftedTargeting(stored, draft);
  const repeated = targetingFields.filter(
    (field) => draft.values[field] !== undefined && isSame(drafted[field], stored[field]),
  );

  return repeated.length === 0 ? draft : { ...draft, ...withoutLists(draft, repeated) };
}

export function withoutSaved(
  { replaced: _replaced, ...draft }: TargetingDraft,
  saved: TargetingDraft,
  fields: readonly TargetingField[],
  stored: Targeting,
): TargetingDraft {
  const isSaved = (field: TargetingField) => draft.values[field] === saved.values[field];
  const { before, values } = withoutLists(draft, fields.filter(isSaved));
  const storedBefore: TargetingChanges = { ...draft.storedBefore };
  const typed = { ...draft.typed };

  // A list changed while it was being saved was made from the saved one.
  const startFromSaved = <Field extends TargetingField>(field: Field) => {
    const seen: Targeting[Field] | undefined = before[field];

    if (seen !== undefined && saved.values[field] !== undefined) {
      before[field] = draftedList(field, seen, saved).list;
      storedBefore[field] = stored[field];
    }
  };

  fields.filter((field) => !isSaved(field)).forEach(startFromSaved);

  for (const field of fields.filter(isTypedField)) {
    if (typed[field] === saved.typed[field]) {
      typed[field] = undefined;
    }
  }

  return { ...draft, before, storedBefore, typed, values };
}

export function withoutFields(
  { replaced: _replaced, ...draft }: TargetingDraft,
  fields: readonly TargetingField[],
): TargetingDraft {
  const typed = { ...draft.typed };

  for (const field of fields.filter(isTypedField)) {
    typed[field] = undefined;
  }

  return { ...draft, ...withoutLists(draft, fields), typed };
}
