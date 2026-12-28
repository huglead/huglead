"use client";

import { useKeywordIdeas } from "../../../hooks/useKeywordIdeas";
import { useKeywordsWithoutRoom } from "../../../hooks/useKeywordsWithoutRoom";
import { useTypedTargetingField } from "../../../hooks/useTargetingField";
import { isSame } from "../../../lib/autosave";
import { keywordRoomNotes } from "../../../lib/keyword-room";
import { AutosaveField } from "../../forms/AutosaveField";
import type { CampaignSection } from "../campaigns/CampaignSettingsPage";
import { ProductSettingsFields } from "../product/ProductSettingsForm";
import { KeywordRoom } from "./KeywordRoom";
import { KeywordsField } from "./KeywordsField";
import { SingleFieldSection } from "./SingleFieldSection";

export function KeywordsForm({
  campaign,
  canManage,
  isLapsed,
  organizationId,
  page,
  product,
}: Readonly<CampaignSection>) {
  const ideas = useKeywordIdeas(organizationId, campaign.id);
  const { autosave, targeting } = useTypedTargetingField({
    campaign,
    canManage,
    field: "keywords",
    organizationId,
    page,
  });
  const withoutRoom = useKeywordsWithoutRoom({
    campaign,
    isSearching: !isLapsed && campaign.state !== "paused" && product.status !== "needs_description",
    organizationId,
  });
  const isStored = isSame(autosave.value, campaign.keywords);
  const roomNotes = isStored ? keywordRoomNotes(withoutRoom, campaign.keywords) : [];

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
              product={{ ...product, keywordSuggestions: campaign.keywordSuggestions }}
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
