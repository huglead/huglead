"use client";

import { routes } from "@huglead/shared/constants";
import { useKeywordIdeas } from "../../../hooks/useKeywordIdeas";
import { useKeywordsWithoutRoom } from "../../../hooks/useKeywordsWithoutRoom";
import { useTypedTargetingField } from "../../../hooks/useTargetingField";
import { isSame } from "../../../lib/autosave";
import { keywordRoomNotes } from "../../../lib/keyword-room";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { AutosaveField } from "../../forms/AutosaveField";
import { ProductSettingsFields } from "../product/ProductSettingsForm";
import type { ProductSection } from "../product/ProductSettingsPage";
import { KeywordRoom } from "./KeywordRoom";
import { KeywordsField } from "./KeywordsField";
import { SingleFieldSection } from "./SingleFieldSection";

export function KeywordsForm({
  canManage,
  isLapsed,
  organizationId,
  product,
}: Readonly<ProductSection>) {
  const { slug } = useActiveOrganization();
  const ideas = useKeywordIdeas(organizationId);
  const { autosave, targeting } = useTypedTargetingField({
    canManage,
    field: "keywords",
    organizationId,
    page: { href: routes.organizationKeywords(slug), name: "Keywords" },
    product,
  });
  const withoutRoom = useKeywordsWithoutRoom({ isLapsed, organizationId, product });
  const isStored = isSame(autosave.value, product.keywords);
  const roomNotes = isStored ? keywordRoomNotes(withoutRoom, product.keywords) : [];

  return (
    <ProductSettingsFields canManage={canManage}>
      <AutosaveField autosave={autosave}>
        {({ status, ...slots }) => (
          <SingleFieldSection
            description="Huglead searches Reddit, X and LinkedIn for these, from the top, as long as there is room."
            status={status}
            title="What to search for"
          >
            <KeywordsField
              ideas={isLapsed ? null : ideas}
              product={product}
              targeting={targeting}
              {...slots}
            >
              {roomNotes.length === 0 ? null : <KeywordRoom notes={roomNotes} />}
            </KeywordsField>
          </SingleFieldSection>
        )}
      </AutosaveField>
    </ProductSettingsFields>
  );
}
