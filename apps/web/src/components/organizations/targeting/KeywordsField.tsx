"use client";

import { productLimits } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import type { ReactNode } from "react";
import type { KeywordIdeas } from "../../../hooks/useKeywordIdeas";
import type { TypedTargetingForm } from "../../../hooks/useTargetingDraft";
import { canSuggestKeywords, openSuggestions } from "../../../lib/keyword-ideas";
import { typedFieldLimits } from "../../../lib/targeting-draft";
import type { AutosaveSlots } from "../../forms/AutosaveField";
import { ChipField } from "../../forms/ChipField";
import { KeywordSuggestions } from "./KeywordSuggestions";

interface KeywordsFieldProps extends AutosaveSlots {
  children?: ReactNode;
  ideas: KeywordIdeas | null;
  product: ProductDto | null;
  targeting: TypedTargetingForm;
}

export function KeywordsField({
  children,
  ideas,
  product,
  targeting,
  ...slots
}: Readonly<KeywordsFieldProps>) {
  const { change, isReadOnly, problemOf, setTyped, typed, values } = targeting;
  const { keywords } = values;
  const suggestions = openSuggestions(product, keywords);
  const offeredIdeas = canSuggestKeywords(product) ? ideas : null;
  const isFull = keywords.length >= productLimits.keywords.MAX_ITEMS;

  return (
    <>
      <ChipField
        emptyText={isReadOnly ? "None" : undefined}
        itemName="keyword"
        label="Keywords"
        limits={typedFieldLimits.keywords}
        onChange={(next) => change({ keywords: next })}
        onTextChange={(text) => setTyped("keywords", text)}
        placeholder="Add a keyword"
        problem={problemOf?.("keywords")}
        readOnly={isReadOnly}
        text={typed.keywords ?? ""}
        values={keywords}
        {...slots}
      />
      {children}
      {!isReadOnly && !isFull && (offeredIdeas !== null || suggestions.length > 0) ? (
        <KeywordSuggestions
          askLabel={product?.keywordSuggestions.length === 0 ? "Suggest keywords" : "Suggest more"}
          ideas={offeredIdeas}
          onAdd={(keyword) => change({ keywords: [...keywords, keyword] })}
          suggestions={suggestions}
        />
      ) : null}
    </>
  );
}
