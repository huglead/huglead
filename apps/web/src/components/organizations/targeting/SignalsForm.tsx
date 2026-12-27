"use client";

import { routes } from "@huglead/shared/constants";
import { useTargetingField } from "../../../hooks/useTargetingField";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { AutosaveField } from "../../forms/AutosaveField";
import { ProductSettingsFields } from "../product/ProductSettingsForm";
import type { ProductSection } from "../product/ProductSettingsPage";
import { SignalsField } from "./SignalsField";
import { SingleFieldSection } from "./SingleFieldSection";

export function SignalsForm({ canManage, organizationId, product }: Readonly<ProductSection>) {
  const { slug } = useActiveOrganization();
  const { autosave, targeting } = useTargetingField({
    canManage,
    field: "trackedEvents",
    organizationId,
    page: { href: routes.organizationSignals(slug), name: "Signals" },
    product,
  });

  return (
    <ProductSettingsFields canManage={canManage}>
      <AutosaveField autosave={autosave}>
        {({ status, ...slots }) => (
          <SingleFieldSection
            description="Huglead always looks for posts from people who need what you sell. These add to that. Switching one off stops its searches."
            status={status}
            title="Buying moments"
          >
            <SignalsField targeting={targeting} {...slots} />
          </SingleFieldSection>
        )}
      </AutosaveField>
    </ProductSettingsFields>
  );
}
