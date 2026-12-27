"use client";

import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { Button, cn } from "@huglead/ui";
import type { ReactNode } from "react";
import { useInlineEditor } from "../../hooks/useInlineEditor";
import { ContactEditor, type ContactEditorProps } from "./ContactEditor";
import { EditButton } from "./EditButton";

interface EditableLineProps extends Omit<ContactEditorProps, "lead" | "onClose"> {
  /** What the button says that adds a detail nobody knows yet. */
  add?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Undefined while it loads, when only the list's part of the lead is there. */
  lead: LeadDetailsDto | undefined;
  /** What takes the place of the line for a screen reader while it is edited. */
  whileEditing?: ReactNode;
}

/** A detail of a person that turns into an input. */
export function EditableLine({
  add,
  children,
  className,
  field,
  inputClassName,
  lead,
  organizationId,
  whileEditing,
}: Readonly<EditableLineProps>) {
  const { close, isOpen, open, triggerRef } = useInlineEditor();

  // A lead that is only a company has nobody whose details could be corrected.
  if (lead === undefined || lead.contact.isCompanyOnly) {
    return className === undefined ? children : <div className={className}>{children}</div>;
  }

  if (isOpen) {
    return (
      <>
        {whileEditing}
        <ContactEditor
          field={field}
          inputClassName={inputClassName}
          lead={lead}
          onClose={close}
          organizationId={organizationId}
        />
      </>
    );
  }

  return add === undefined ? (
    <div className={cn("flex items-start gap-1", className)}>
      {children}
      <EditButton field={field} onClick={open} ref={triggerRef} />
    </div>
  ) : (
    <Button className="w-fit gap-2.5" onClick={open} ref={triggerRef} variant="link">
      {add}
    </Button>
  );
}
