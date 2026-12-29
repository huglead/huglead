"use client";

import { routes } from "@huglead/shared/constants";
import type { TargetingForm } from "../../../hooks/useTargetingDraft";
import { useCompetitorsField } from "../../../hooks/useTargetingField";
import { useXAccountsNotFound } from "../../../hooks/useXAccountsNotFound";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { AutosaveField } from "../../forms/AutosaveField";
import { GroupError } from "../../forms/GroupError";
import { ProductSettingsFields } from "../product/ProductSettingsForm";
import type { ProductSection } from "../product/ProductSettingsPage";
import { CompetitorsField } from "./CompetitorsField";
import { SingleFieldSection } from "./SingleFieldSection";

export function CompetitorsForm({
  canManage,
  isLapsed,
  organizationId,
  product,
}: Readonly<ProductSection>) {
  const { slug } = useActiveOrganization();
  const { autosave, targeting } = useCompetitorsField({
    canManage,
    organizationId,
    page: { href: routes.organizationCompetitors(slug), name: "Competitors" },
    product,
  });
  const hasXAccount = targeting.values.competitors.some(({ xHandle }) => xHandle !== null);
  const notFound = useXAccountsNotFound({
    enabled: !isLapsed,
    followsChanges: true,
    organizationId,
  });

  const change: TargetingForm["change"] = (changes) => {
    targeting.change(changes);
    autosave.flush();
  };

  return (
    <ProductSettingsFields canManage={canManage}>
      <AutosaveField autosave={autosave}>
        {({ error, errorAction, ref, status }) => (
          <SingleFieldSection
            description={
              hasXAccount
                ? "Huglead looks for buyers among the people who engage with them on LinkedIn, and on X where it knows their account."
                : "Huglead looks for buyers among the people who engage with them on LinkedIn."
            }
            ref={(section) => ref?.(section?.querySelector<HTMLElement>('[role="group"]') ?? null)}
            status={status}
            title="Who to watch"
          >
            <CompetitorsField
              canSearch={!isLapsed}
              organizationId={organizationId}
              product={product}
              targeting={{ ...targeting, change }}
              xHandlesNotFound={notFound.competitors}
            />
            <GroupError action={errorAction}>{error}</GroupError>
          </SingleFieldSection>
        )}
      </AutosaveField>
    </ProductSettingsFields>
  );
}
