import { PencilSquareIcon } from "@heroicons/react/24/outline";
import { SequenceNote } from "./SequenceNote";

export function EditingNote() {
  return (
    <SequenceNote icon={PencilSquareIcon} tone="accent">
      Sending waits while you edit.
    </SequenceNote>
  );
}
