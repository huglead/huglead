import { XMarkIcon } from "@heroicons/react/24/outline";
import { Button, type ButtonProps } from "@huglead/ui";
import type { ChangeLead } from "../../hooks/useChangeLead";

interface RejectButtonProps {
  changeLead: ChangeLead;
  name: string;
  onRejected: () => void;
  size?: ButtonProps["size"];
}

export function RejectButton({
  changeLead: { change, statusOf },
  name,
  onRejected,
  size = "sm",
}: Readonly<RejectButtonProps>) {
  return (
    <Button
      className="z-10"
      color="neutral"
      failedLabel="Try again"
      onClick={() =>
        change({ rejection: { reason: null }, type: "reject" }, { onSuccess: onRejected })
      }
      size={size}
      spinnerOnly
      status={statusOf("reject")}
      variant="plain"
    >
      <XMarkIcon aria-hidden="true" data-slot="icon" />
      Reject
      <span className="sr-only"> {name}</span>
    </Button>
  );
}
