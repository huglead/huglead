"use client";

import { productLimits, routes } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import { canBePublicAddress } from "@huglead/shared/utils";
import { useProductField } from "../../hooks/useProductField";
import { useIsUpdatingOrganization } from "../../hooks/useUpdateOrganization";
import { autosaveWait, type AutosaveCheck } from "../../lib/autosave";
import { onboardingRefusalOf, websiteIssueHelp } from "../../lib/website-issue";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { AutosaveTextField } from "../forms/AutosaveTextField";

interface OrganizationWebsiteFormProps {
  organizationId: string;
  product: ProductDto;
}

function refusalText(err: unknown): string | null {
  const refusal = onboardingRefusalOf(err);
  return refusal === null ? null : websiteIssueHelp[refusal].message;
}

function checkAddress(typed: string): AutosaveCheck<string> {
  const address = typed.trim();

  return address === "" || canBePublicAddress(address)
    ? { ok: true, value: address }
    : { error: websiteIssueHelp.not_public.message, ok: false };
}

export function OrganizationWebsiteForm({
  organizationId,
  product,
}: Readonly<OrganizationWebsiteFormProps>) {
  const { slug } = useActiveOrganization();
  const isMovingToNewSlug = useIsUpdatingOrganization();
  const website = useProductField<string>({
    explain: refusalText,
    failedText: "Couldn't save the website.",
    organizationId,
    page: { href: routes.organizationSettings(slug), name: "Organization settings" },
    product,
    read: (stored) => stored.website ?? "",
    toChanges: (address) => ({ website: address || null }),
    validate: checkAddress,
    waitMs: autosaveWait.leaving,
  });

  return (
    <AutosaveTextField
      autoCapitalize="none"
      autoComplete="url"
      autosave={website}
      inputMode="url"
      label="Website"
      maxLength={productLimits.website.MAX_LENGTH}
      placeholder="yourcompany.com"
      readOnly={isMovingToNewSlug}
      spellCheck={false}
    />
  );
}
