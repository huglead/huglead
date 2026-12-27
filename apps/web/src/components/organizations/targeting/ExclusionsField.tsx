import type { TypedTargetingForm } from "../../../hooks/useTargetingDraft";
import { typedFieldLimits } from "../../../lib/targeting-draft";
import type { AutosaveSlots } from "../../forms/AutosaveField";
import { ChipField } from "../../forms/ChipField";

interface ExclusionsFieldProps extends AutosaveSlots {
  targeting: TypedTargetingForm;
}

export function ExclusionsField({ targeting, ...slots }: Readonly<ExclusionsFieldProps>) {
  const { change, isReadOnly, problemOf, setTyped, typed, values } = targeting;

  return (
    <ChipField
      emptyText={isReadOnly ? "None" : undefined}
      itemName="company or word"
      label="Companies and words"
      limits={typedFieldLimits.exclusions}
      onChange={(exclusions) => change({ exclusions })}
      onTextChange={(text) => setTyped("exclusions", text)}
      placeholder="Add a company or word"
      problem={problemOf?.("exclusions")}
      readOnly={isReadOnly}
      text={typed.exclusions ?? ""}
      values={values.exclusions}
      {...slots}
    />
  );
}
