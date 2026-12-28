"use client";

import {
  CampaignGoalSchema,
  MessageToneSchema,
  type CampaignGoal,
  type MessageTone,
} from "@huglead/shared/dtos";
import { checkWithSchema } from "../../../hooks/useAutosave";
import { useCampaignField } from "../../../hooks/useCampaignField";
import { useProductField } from "../../../hooks/useProductField";
import { autosaveWait } from "../../../lib/autosave";
import { CompanyGoalsFormSchema } from "../../../lib/company-goals-form";
import { productListMerges } from "../../../lib/product-lists";
import { AccountSection } from "../../account/AccountSection";
import { AutosaveField, autosavedRows } from "../../forms/AutosaveField";
import type { CampaignSection } from "../campaigns/CampaignSettingsPage";
import { ProductSettingsFields } from "../product/ProductSettingsForm";
import { SingleFieldSection } from "../targeting/SingleFieldSection";
import { CampaignGoalCards, MessageToneCards, PainPointsList } from "./CompanyGoalsFields";

export function GoalsForm({
  campaign,
  canManage,
  hasSeveralCampaigns,
  organizationId,
  page,
  product,
}: Readonly<CampaignSection>) {
  const shared = { failedText: "Couldn't save this.", organizationId, page };
  const goal = useCampaignField<CampaignGoal | null>({
    ...shared,
    campaign,
    read: ({ campaignGoal }) => campaignGoal,
    toChanges: (campaignGoal) => ({ campaignGoal: campaignGoal ?? undefined }),
    waitMs: autosaveWait.choice,
  });
  const tone = useProductField<MessageTone | null>({
    ...shared,
    product,
    read: (stored) => stored.tone,
    toChanges: (chosen) => ({ tone: chosen ?? undefined }),
    waitMs: autosaveWait.choice,
  });
  const painPoints = useProductField<string[]>({
    ...shared,
    merge: productListMerges.painPoints,
    product,
    read: (stored) => stored.painPoints,
    toChanges: (items) => ({ painPoints: items }),
    validate: (typed) => checkWithSchema(CompanyGoalsFormSchema.shape.painPoints, typed),
    waitMs: autosaveWait.text,
  });

  const goalCards = {
    onChange: (value: string) => goal.change(CampaignGoalSchema.parse(value)),
    value: goal.value ?? "",
  };

  return (
    <ProductSettingsFields canManage={canManage}>
      {hasSeveralCampaigns ? (
        <AutosaveField autosave={goal}>
          {({ status, ...slots }) => (
            <SingleFieldSection
              description="It shapes the messages Huglead writes for this campaign from now on."
              status={status}
              title="Campaign goal"
            >
              <CampaignGoalCards {...goalCards} {...slots} />
            </SingleFieldSection>
          )}
        </AutosaveField>
      ) : null}
      <AccountSection
        description={
          hasSeveralCampaigns
            ? "The same for every campaign. Your tone shapes the messages Huglead writes from now on."
            : "Your goal and tone shape the messages Huglead writes from now on."
        }
        title="Messages"
      >
        {hasSeveralCampaigns ? null : (
          <AutosaveField autosave={goal}>
            {(slots) => <CampaignGoalCards {...goalCards} {...slots} />}
          </AutosaveField>
        )}
        <AutosaveField autosave={tone}>
          {(slots) => (
            <MessageToneCards
              onChange={(value) => tone.change(MessageToneSchema.parse(value))}
              value={tone.value ?? ""}
              {...slots}
            />
          )}
        </AutosaveField>
      </AccountSection>
      <AccountSection
        description={
          hasSeveralCampaigns
            ? "The same for every campaign. Messages and searches use them."
            : "Messages and searches use them."
        }
        title="Pain points"
      >
        <AutosaveField autosave={painPoints}>
          {(slots) => <PainPointsList {...autosavedRows(painPoints)} {...slots} />}
        </AutosaveField>
      </AccountSection>
    </ProductSettingsFields>
  );
}
