import { industries, productLimits } from "@huglead/shared/constants";
import type { TargetingForm } from "../../../hooks/useTargetingDraft";
import type { AutosaveSlots } from "../../forms/AutosaveField";
import { ChoiceField } from "../../forms/ChoiceField";

interface TargetIndustriesFieldProps extends AutosaveSlots {
  targeting: TargetingForm;
}

export function TargetIndustriesField({
  targeting,
  ...slots
}: Readonly<TargetIndustriesFieldProps>) {
  return (
    <ChoiceField
      addLabel="Add industry"
      allLabel="All industries"
      chosen={targeting.values.targetIndustries}
      label="Industries"
      maxItems={productLimits.targetIndustries.MAX_ITEMS}
      onChange={(targetIndustries) => targeting.change({ targetIndustries })}
      options={industries}
      readOnly={targeting.isReadOnly}
      searchLabel="Search industries"
      {...slots}
    />
  );
}
