"use client";

import { productLimits } from "@huglead/shared/constants";
import type { CampaignGoal, MessageTone } from "@huglead/shared/dtos";
import { RadioCards, type RadioCardOption } from "@huglead/ui";
import { Controller, useFormState, type Control } from "react-hook-form";
import type { CompanyGoalsFormValues } from "../../../lib/company-goals-form";
import type { AutosaveSlots } from "../../forms/AutosaveField";
import { TextListField, type TextListFieldProps } from "../../forms/TextListField";

type OptionsOf<Value extends string> = readonly (RadioCardOption & { value: Value })[];

const GOALS: OptionsOf<CampaignGoal> = [
  {
    description: "Get people talking before you offer anything",
    label: "Start conversations",
    value: "conversations",
  },
  {
    description: "Ask for a meeting early",
    label: "Book calls or demos",
    value: "meetings",
  },
];

const TONES: OptionsOf<MessageTone> = [
  { description: "Formal, polished", label: "Professional", value: "professional" },
  { description: "Friendly, casual", label: "Conversational", value: "conversational" },
  { description: "Bold, confident", label: "Direct", value: "direct" },
];

interface GoalCardsProps extends AutosaveSlots {
  onChange: (value: string) => void;
  value: string;
}

export function CampaignGoalCards({ onChange, ...cards }: Readonly<GoalCardsProps>) {
  return (
    <RadioCards
      label="Campaign goal"
      onValueChange={onChange}
      options={GOALS}
      required
      {...cards}
    />
  );
}

export function MessageToneCards({ onChange, ...cards }: Readonly<GoalCardsProps>) {
  return (
    <RadioCards
      className="sm:grid-cols-3"
      label="Message tone"
      onValueChange={onChange}
      options={TONES}
      required
      {...cards}
    />
  );
}

type PainPointsListProps = Omit<
  TextListFieldProps,
  "id" | "itemName" | "label" | "limits" | "placeholder" | "required"
>;

export function PainPointsList(list: Readonly<PainPointsListProps>) {
  return (
    <TextListField
      id="company-pain-points"
      itemName="pain point"
      label="Your customers' pain points"
      limits={productLimits.painPoints}
      placeholder="Add a pain point"
      {...list}
    />
  );
}

interface CompanyGoalsFieldsProps<Output> {
  control: Control<CompanyGoalsFormValues, unknown, Output>;
}

export function PainPointsField<Output>({ control }: Readonly<CompanyGoalsFieldsProps<Output>>) {
  const { errors } = useFormState({ control });

  return (
    <Controller
      control={control}
      name="painPoints"
      render={({ field }) => (
        <PainPointsList
          error={errors.painPoints?.message}
          items={field.value}
          onChange={field.onChange}
          ref={field.ref}
        />
      )}
    />
  );
}

export function CampaignGoalFields<Output>({ control }: Readonly<CompanyGoalsFieldsProps<Output>>) {
  const { errors } = useFormState({ control });

  return (
    <>
      <Controller
        control={control}
        name="campaignGoal"
        render={({ field: { onChange, value } }) => (
          <CampaignGoalCards
            error={errors.campaignGoal?.message}
            onChange={onChange}
            value={value}
          />
        )}
      />

      <Controller
        control={control}
        name="tone"
        render={({ field: { onChange, value } }) => (
          <MessageToneCards error={errors.tone?.message} onChange={onChange} value={value} />
        )}
      />
    </>
  );
}
