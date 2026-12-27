import { PencilSquareIcon } from "@heroicons/react/24/outline";
import { ButtonIcon } from "@huglead/ui";
import type { Ref } from "react";
import { type ContactField, contactFieldTexts } from "../../lib/lead-contact";

interface EditButtonProps {
  field: ContactField;
  onClick: () => void;
  ref: Ref<HTMLButtonElement>;
}

export function EditButton({ field, onClick, ref }: Readonly<EditButtonProps>) {
  return (
    <ButtonIcon
      aria-label={contactFieldTexts[field].edit}
      className="-my-1 text-fg-subtle"
      onClick={onClick}
      ref={ref}
    >
      <PencilSquareIcon aria-hidden="true" className="size-4" />
    </ButtonIcon>
  );
}
