"use client";

import { GlobeAltIcon } from "@heroicons/react/24/outline";
import { Button } from "@huglead/ui";
import { useFormState, useWatch } from "react-hook-form";
import { useProductForm } from "../../../hooks/useProductForm";
import { useXAccountsNotFound } from "../../../hooks/useXAccountsNotFound";
import {
  accountNameList,
  companyAccountFields,
  foundAccounts,
  notFoundTexts,
  personalAccountFields,
  socialAccountsChangesSchema,
  toSocialAccountsFormValues,
} from "../../../lib/social-accounts-form";
import { AccountSection } from "../../account/AccountSection";
import { DraftNote } from "../product/DraftNote";
import { ProductSettingsForm } from "../product/ProductSettingsForm";
import type { ProductSection } from "../product/ProductSettingsPage";
import { SocialAccountFields } from "./SocialAccountFields";

export function SocialAccountsForm({
  canManage,
  isLapsed,
  organizationId,
  product,
}: Readonly<ProductSection>) {
  const { changed, fill, form, isChanged, isSaving, save } = useProductForm({
    changesSchema: socialAccountsChangesSchema,
    failedText: "Couldn't save your accounts. Please try again.",
    organizationId,
    product,
    toValues: toSocialAccountsFormValues,
  });
  const { control, register } = form;
  const { errors } = useFormState({ control });
  const typed = useWatch({ control });
  const found = foundAccounts(product, changed);
  const notFound = useXAccountsNotFound({
    enabled: !isLapsed,
    followsChanges: true,
    organizationId,
  });
  const hints = notFoundTexts(typed, notFound.own);

  return (
    <>
      {canManage && found !== null ? (
        <DraftNote
          action={
            <Button
              className="max-sm:w-full"
              onClick={() => fill(found)}
              size="sm"
              softDisabled={isSaving}
            >
              Fill in
            </Button>
          }
          icon={GlobeAltIcon}
          text={`Not confirmed yet: ${accountNameList(found)}. Huglead reads an account only after you save it.`}
        />
      ) : null}

      <ProductSettingsForm
        canManage={canManage}
        isChanged={isChanged}
        isSaving={isSaving}
        onSave={save}
      >
        <AccountSection
          description="People who engage with these accounts can become leads."
          title="Company"
        >
          <SocialAccountFields
            errors={errors}
            fields={companyAccountFields}
            hints={hints}
            register={register}
            saysWhatIsRead
          />
        </AccountSection>
        <AccountSection description="Yours, if you post there yourself." title="Personal">
          <SocialAccountFields
            errors={errors}
            fields={personalAccountFields}
            hints={hints}
            register={register}
            saysWhatIsRead
          />
        </AccountSection>
      </ProductSettingsForm>
    </>
  );
}
