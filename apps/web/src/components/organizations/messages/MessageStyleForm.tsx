"use client";

import type { MessageMode, MessageStyleDto } from "@huglead/shared/dtos";
import { RadioCards, Text, type RadioCardOption } from "@huglead/ui";
import { useMessageStyleForm } from "../../../hooks/useMessageStyleForm";
import { AccountSection } from "../../account/AccountSection";
import { AutosaveField } from "../../forms/AutosaveField";
import type { CampaignSection } from "../campaigns/CampaignSettingsPage";
import { ProductSettingsFields } from "../product/ProductSettingsForm";
import { TemplateSection } from "./TemplateSection";

const MODES: readonly (RadioCardOption & { value: MessageMode })[] = [
  {
    description: "Huglead writes each message from what the lead said or did",
    label: "AI-powered icebreaker",
    value: "ai",
  },
  {
    description: "Every lead gets your words, with their details filled in",
    label: "My own template",
    value: "template",
  },
];

interface MessageStyleFormProps extends Omit<CampaignSection, "product"> {
  style: MessageStyleDto;
}

export function MessageStyleForm({
  campaign,
  canManage,
  isLapsed,
  organizationId,
  page,
  style,
}: Readonly<MessageStyleFormProps>) {
  const form = useMessageStyleForm({ campaignId: campaign.id, organizationId, page, style });
  const { autosave, chooseMode, mode, saveOf } = form;
  const isWaitingForTemplate =
    mode === "template" && style.mode === "ai" && autosave.status !== "saving";

  return (
    <ProductSettingsFields canManage={canManage}>
      <AccountSection
        description="One choice for every lead in this campaign."
        title="How messages are written"
      >
        <AutosaveField autosave={saveOf("mode")}>
          {(slots) => (
            <RadioCards
              label="First message"
              onValueChange={(value) => chooseMode(value === "template" ? value : "ai")}
              options={MODES}
              value={mode}
              {...slots}
            />
          )}
        </AutosaveField>
        {isWaitingForTemplate ? (
          <Text className="text-dense/4.5 text-fg-muted" role="status">
            AI messages stay on until your template is ready.
          </Text>
        ) : null}
      </AccountSection>

      {mode === "template" ? (
        <TemplateSection
          campaign={campaign}
          canManage={canManage}
          form={form}
          isLapsed={isLapsed}
          organizationId={organizationId}
          style={style}
        />
      ) : null}
    </ProductSettingsFields>
  );
}
