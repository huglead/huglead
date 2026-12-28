"use client";

import { productLimits } from "@huglead/shared/constants";
import { LabeledField, Textarea } from "@huglead/ui";
import { checkWithSchema } from "../../../hooks/useAutosave";
import { useCampaignField } from "../../../hooks/useCampaignField";
import { autosaveWait } from "../../../lib/autosave";
import { IdealCustomerSchema } from "../../../lib/campaigns";
import { AutosaveField } from "../../forms/AutosaveField";
import type { CampaignSection } from "../campaigns/CampaignSettingsPage";
import { SingleFieldSection } from "./SingleFieldSection";

const FIELD_ID = "ideal-customer";

type IdealCustomerSectionProps = Pick<CampaignSection, "campaign" | "organizationId" | "page">;

export function IdealCustomerSection({
  campaign,
  organizationId,
  page,
}: Readonly<IdealCustomerSectionProps>) {
  const autosave = useCampaignField<string>({
    campaign,
    failedText: "Couldn't save this.",
    organizationId,
    page,
    read: ({ idealCustomer }) => idealCustomer,
    toChanges: (idealCustomer) => ({ idealCustomer }),
    validate: (typed) => checkWithSchema(IdealCustomerSchema, typed),
    waitMs: autosaveWait.text,
  });

  return (
    <AutosaveField autosave={autosave}>
      {({ ref, status, ...slots }) => (
        <SingleFieldSection
          description="Who needs this most, and when. Huglead searches and scores with it."
          status={status}
          title="Ideal customer"
        >
          <LabeledField htmlFor={FIELD_ID} label="Ideal customer" required {...slots}>
            <Textarea
              aria-required
              id={FIELD_ID}
              maxLength={productLimits.idealCustomer.MAX_LENGTH}
              onChange={(event) => autosave.change(event.target.value)}
              ref={ref}
              value={autosave.value}
            />
          </LabeledField>
        </SingleFieldSection>
      )}
    </AutosaveField>
  );
}
