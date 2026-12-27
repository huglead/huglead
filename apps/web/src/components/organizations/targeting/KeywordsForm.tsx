"use client";

import { useKeywordIdeas } from "../../../hooks/useKeywordIdeas";
import { useKeywordsWithoutRoom } from "../../../hooks/useKeywordsWithoutRoom";
import { useTargetingSettings } from "../../../hooks/useTargetingSettings";
import { keywordRoomNotes } from "../../../lib/keyword-room";
import type { ProductSection } from "../product/ProductSettingsPage";
import { KeywordRoom } from "./KeywordRoom";
import { KeywordsField } from "./KeywordsField";
import { SingleFieldSection } from "./SingleFieldSection";
import { TargetingFormFrame } from "./TargetingFormFrame";

const FIELDS = ["keywords"] as const;

export function KeywordsForm(section: Readonly<ProductSection>) {
  const { canManage, isLapsed, organizationId, product } = section;
  const ideas = useKeywordIdeas(organizationId);
  const settings = useTargetingSettings({ ...section, fields: FIELDS });
  const { targeting } = settings;
  const waiting = useKeywordsWithoutRoom({ isLapsed, organizationId, product });
  const roomNotes = keywordRoomNotes(waiting, targeting.values.keywords);

  return (
    <TargetingFormFrame canManage={canManage} settings={settings}>
      <SingleFieldSection
        description="Huglead searches Reddit, X and LinkedIn for these, from the top, as long as there is room."
        title="What to search for"
      >
        <KeywordsField ideas={isLapsed ? null : ideas} product={product} targeting={targeting}>
          {roomNotes.length === 0 ? null : <KeywordRoom notes={roomNotes} />}
        </KeywordsField>
      </SingleFieldSection>
    </TargetingFormFrame>
  );
}
