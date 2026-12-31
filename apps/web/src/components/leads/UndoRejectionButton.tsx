import { ArrowUturnLeftIcon } from "@heroicons/react/24/outline";
import { Button } from "@huglead/ui";
import type { ChangeLead } from "../../hooks/useChangeLead";

interface UndoRejectionButtonProps {
  changeLead: ChangeLead;
  onUndone: () => void;
  size: "md" | "xs";
}

export function UndoRejectionButton({
  changeLead: { change, statusOf },
  onUndone,
  size,
}: Readonly<UndoRejectionButtonProps>) {
  return (
    <Button
      color="neutral"
      failedLabel="Try again"
      onClick={() => change({ type: "undo_rejection" }, { onSuccess: onUndone })}
      size={size}
      status={statusOf("undo_rejection")}
      variant="plain"
    >
      {size === "md" ? <ArrowUturnLeftIcon aria-hidden="true" /> : null}
      Undo
    </Button>
  );
}
