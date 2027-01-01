import { PencilSquareIcon } from "@heroicons/react/24/outline";
import { EDITING_TEXT } from "../../../lib/sequences";
import { SequenceNote } from "./SequenceNote";

export function EditingNote() {
  return (
    <SequenceNote icon={PencilSquareIcon} tone="accent">
      {EDITING_TEXT}
    </SequenceNote>
  );
}
