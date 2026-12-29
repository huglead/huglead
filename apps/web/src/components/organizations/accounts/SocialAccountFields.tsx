"use client";

import { productLimits } from "@huglead/shared/constants";
import { InfoHint, Input, LabeledField } from "@huglead/ui";
import type { FieldErrors, UseFormRegisterReturn } from "react-hook-form";
import type { AccountField, SocialAccountsFormValues } from "../../../lib/social-accounts-form";

interface SocialAccountFieldsProps {
  errors: FieldErrors<SocialAccountsFormValues>;
  fields: readonly AccountField[];
  hints?: Partial<SocialAccountsFormValues>;
  register: (name: AccountField["name"]) => UseFormRegisterReturn;
  saysWhatIsRead?: boolean;
}

export function SocialAccountFields({
  errors,
  fields,
  hints = {},
  register,
  saysWhatIsRead = false,
}: Readonly<SocialAccountFieldsProps>) {
  return (
    <div className="grid gap-x-3.5 gap-y-4 min-[30rem]:grid-cols-2">
      {fields.map(({ label, name, placeholder, readsText }) => (
        <LabeledField
          error={errors[name]?.message ?? hints[name]}
          htmlFor={`company-${name}`}
          info={saysWhatIsRead ? <InfoHint about={label}>{readsText}</InfoHint> : undefined}
          key={name}
          label={label}
        >
          <Input
            autoCapitalize="none"
            id={`company-${name}`}
            maxLength={productLimits.account.MAX_LENGTH}
            placeholder={placeholder}
            size="roomy"
            spellCheck={false}
            type="text"
            {...register(name)}
          />
        </LabeledField>
      ))}
    </div>
  );
}
