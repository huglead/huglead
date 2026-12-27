import type { TypedTargetingForm } from "../../../hooks/useTargetingDraft";
import { typedFieldLimits } from "../../../lib/targeting-draft";
import type { AutosaveSlots } from "../../forms/AutosaveField";
import { ChipField } from "../../forms/ChipField";

interface TargetTitlesFieldProps extends AutosaveSlots {
  targeting: TypedTargetingForm;
}

export function TargetTitlesField({ targeting, ...slots }: Readonly<TargetTitlesFieldProps>) {
  const { change, isReadOnly, problemOf, setTyped, typed, values } = targeting;

  return (
    <ChipField
      emptyText={isReadOnly ? "All job titles" : undefined}
      itemName="job title"
      label="Job titles"
      limits={typedFieldLimits.targetTitles}
      onChange={(targetTitles) => change({ targetTitles })}
      onTextChange={(text) => setTyped("targetTitles", text)}
      placeholder="Add a job title"
      problem={problemOf?.("targetTitles")}
      readOnly={isReadOnly}
      text={typed.targetTitles ?? ""}
      values={values.targetTitles}
      {...slots}
    />
  );
}
