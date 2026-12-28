"use client";

import {
  CampaignGoalSchema,
  MessageToneSchema,
  type CampaignGoal,
  type MessageTone,
} from "@huglead/shared/dtos";
import { checkWithSchema } from "../../../hooks/useAutosave";
import { useCampaignField } from "../../../hooks/useCampaignField";
import { autosaveWait } from "../../../lib/autosave";
import { CompanyGoalsFormSchema } from "../../../lib/company-goals-form";
import { productListMerges } from "../../../lib/product-lists";
import { AccountSection } from "../../account/AccountSection";
import { AutosaveField, autosavedRows } from "../../forms/AutosaveField";
import type { CampaignSection } from "../campaigns/CampaignSettingsPage";
import { ProductSettingsFields } from "../product/ProductSettingsForm";
import { CampaignGoalCards, MessageToneCards, PainPointsList } from "./CompanyGoalsFields";

export function GoalsForm({
  campaign,
  canManage,
  organizationId,
  page,
}: Readonly<Omit<CampaignSection, "product">>) {
  const shared = { campaign, failedText: "Couldn't save this.", organizationId, page };
  const goal = useCampaignField<CampaignGoal | null>({
    ...shared,
    read: ({ campaignGoal }) => campaignGoal,
    toChanges: (campaignGoal) => ({ campaignGoal: campaignGoal ?? undefined }),
    waitMs: autosaveWait.choice,
  });
  const tone = useCampaignField<MessageTone | null>({
    ...shared,
    read: (stored) => stored.tone,
    toChanges: (chosen) => ({ tone: chosen ?? undefined }),
    waitMs: autosaveWait.choice,
  });
  const painPoints = useCampaignField<string[]>({
    ...shared,
    merge: productListMerges.painPoints,
    read: (stored) => stored.painPoints,
    toChanges: (items) => ({ painPoints: items }),
    validate: (typed) => checkWithSchema(CompanyGoalsFormSchema.shape.painPoints, typed),
    waitMs: autosaveWait.text,
  });

  return (
    <ProductSettingsFields canManage={canManage}>
      <AccountSection
        description="Your goal and tone shape the messages Huglead writes from now on."
        title="Messages"
      >
        <AutosaveField autosave={goal}>
          {(slots) => (
            <CampaignGoalCards
              onChange={(value) => goal.change(CampaignGoalSchema.parse(value))}
              value={goal.value ?? ""}
              {...slots}
            />
          )}
        </AutosaveField>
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
      <AccountSection description="Messages and searches use them." title="Pain points">
        <AutosaveField autosave={painPoints}>
          {(slots) => <PainPointsList {...autosavedRows(painPoints)} {...slots} />}
        </AutosaveField>
      </AccountSection>
    </ProductSettingsFields>
  );
}
