"use client";

import { productLimits } from "@huglead/shared/constants";
import {
  Input,
  LabeledField,
  Select,
  Textarea,
  type InputProps,
  type TextareaProps,
} from "@huglead/ui";
import type { ReactNode } from "react";
import { Controller, useFormState, type UseFormReturn } from "react-hook-form";
import { industryOptions, type CompanyProfileFormValues } from "../../../lib/company-profile-form";
import type { AutosaveSlots } from "../../forms/AutosaveField";
import { TextListField, type TextListFieldProps } from "../../forms/TextListField";

const FIELD_ID = {
  description: "company-description",
  industry: "company-industry",
  keyFeatures: "company-key-features",
  name: "company-name",
  socialProof: "company-social-proof",
} as const;

type FieldSlots = Omit<AutosaveSlots, "ref">;

interface NameFieldProps extends FieldSlots {
  input: InputProps;
}

export function NameField({ input, ...slots }: Readonly<NameFieldProps>) {
  return (
    <LabeledField htmlFor={FIELD_ID.name} label="Company name" required {...slots}>
      <Input
        aria-required
        autoComplete="organization"
        id={FIELD_ID.name}
        maxLength={productLimits.name.MAX_LENGTH}
        size="roomy"
        type="text"
        {...input}
      />
    </LabeledField>
  );
}

interface IndustryFieldProps extends AutosaveSlots {
  onChange: (industry: string) => void;
  value: string;
}

export function IndustryField({ onChange, ref, value, ...slots }: Readonly<IndustryFieldProps>) {
  return (
    <LabeledField htmlFor={FIELD_ID.industry} label="Industry" required {...slots}>
      <Select
        id={FIELD_ID.industry}
        onValueChange={(industry) => onChange(industry ?? "")}
        options={industryOptions(value)}
        placeholder="Choose one"
        ref={ref}
        required
        size="roomy"
        value={value === "" ? null : value}
      />
    </LabeledField>
  );
}

interface DescriptionFieldProps extends FieldSlots {
  input: TextareaProps;
}

export function DescriptionField({ input, ...slots }: Readonly<DescriptionFieldProps>) {
  return (
    <LabeledField
      htmlFor={FIELD_ID.description}
      label="Description and value proposition"
      required
      {...slots}
    >
      <Textarea
        aria-required
        id={FIELD_ID.description}
        maxLength={productLimits.description.MAX_LENGTH}
        placeholder="What you sell, who it is for, and why they choose you"
        {...input}
      />
    </LabeledField>
  );
}

type ListFieldProps = Omit<
  TextListFieldProps,
  "id" | "itemName" | "label" | "limits" | "placeholder" | "required"
>;

export function KeyFeaturesField(list: Readonly<ListFieldProps>) {
  return (
    <TextListField
      id={FIELD_ID.keyFeatures}
      itemName="key feature"
      label="Key features"
      limits={productLimits.keyFeatures}
      placeholder="Add a key feature"
      required
      {...list}
    />
  );
}

export function SocialProofField(list: Readonly<ListFieldProps>) {
  return (
    <TextListField
      id={FIELD_ID.socialProof}
      itemName="social proof"
      label="Social proof"
      limits={productLimits.socialProof}
      placeholder="Add a customer, number or result"
      {...list}
    />
  );
}

interface CompanyNameRowProps {
  children: ReactNode;
}

export function CompanyNameRow({ children }: Readonly<CompanyNameRowProps>) {
  return <div className="grid gap-x-3.5 gap-y-4 min-[30rem]:grid-cols-2">{children}</div>;
}

export type CompanyProfileFieldsProps<Output> = Readonly<
  Pick<UseFormReturn<CompanyProfileFormValues, unknown, Output>, "control" | "register">
>;

export function CompanyNameFields<Output>({
  control,
  register,
}: CompanyProfileFieldsProps<Output>) {
  const { errors } = useFormState({ control });

  return (
    <CompanyNameRow>
      <NameField error={errors.name?.message} input={register("name")} />
      <Controller
        control={control}
        name="industry"
        render={({ field: { onChange, value } }) => (
          <IndustryField error={errors.industry?.message} onChange={onChange} value={value} />
        )}
      />
    </CompanyNameRow>
  );
}

type CompanyDescriptionFieldProps<Output> = CompanyProfileFieldsProps<Output> &
  Readonly<{ rows: number }>;

export function CompanyDescriptionField<Output>({
  control,
  register,
  rows,
}: CompanyDescriptionFieldProps<Output>) {
  const { errors } = useFormState({ control });

  return (
    <DescriptionField
      error={errors.description?.message}
      input={{ ...register("description"), rows }}
    />
  );
}

export function CompanyProofFields<Output>({
  control,
}: Pick<CompanyProfileFieldsProps<Output>, "control">) {
  const { errors } = useFormState({ control });

  return (
    <>
      <Controller
        control={control}
        name="keyFeatures"
        render={({ field }) => (
          <KeyFeaturesField
            error={errors.keyFeatures?.message}
            items={field.value}
            onChange={field.onChange}
            ref={field.ref}
          />
        )}
      />

      <Controller
        control={control}
        name="socialProof"
        render={({ field }) => (
          <SocialProofField
            error={errors.socialProof?.message}
            items={field.value}
            onChange={field.onChange}
            ref={field.ref}
          />
        )}
      />
    </>
  );
}
