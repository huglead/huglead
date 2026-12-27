import { companySizes } from "@huglead/shared/constants";
import type { TargetingForm } from "../../../hooks/useTargetingDraft";
import { companySizeLabel } from "../../../lib/targeting-labels";
import type { AutosaveSlots } from "../../forms/AutosaveField";
import { ToggleField } from "../../forms/ToggleField";

interface TargetCompanySizesFieldProps extends AutosaveSlots {
  targeting: TargetingForm;
}

export function TargetCompanySizesField({
  targeting,
  ...slots
}: Readonly<TargetCompanySizesFieldProps>) {
  return (
    <ToggleField
      allLabel="All sizes"
      chosen={targeting.values.targetCompanySizes}
      label={
        <>
          <span aria-hidden>Company sizes</span>
          <span className="sr-only">Company sizes, employees</span>
        </>
      }
      labelOf={companySizeLabel}
      onChange={(targetCompanySizes) => targeting.change({ targetCompanySizes })}
      options={companySizes}
      readOnly={targeting.isReadOnly}
      {...slots}
    />
  );
}
