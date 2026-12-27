import { Text } from "@huglead/ui";
import type { ReactNode } from "react";

interface GroupErrorProps {
  action?: ReactNode;
  children: string | undefined;
  id?: string;
}

// Why the choices of a `LabeledGroup` are not saved.
export function GroupError({ action, children, id }: Readonly<GroupErrorProps>) {
  if (children === undefined) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <Text
        className="animate-swap-in text-dense/4.5 wrap-anywhere text-danger"
        id={id}
        role="alert"
      >
        {children}
      </Text>
      {action}
    </div>
  );
}
