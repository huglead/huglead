import type { SequenceStatus } from "@huglead/shared/dtos";
import { Chip } from "@huglead/ui";
import { sequenceChip } from "../../../lib/sequences";

interface SequenceStatusChipProps {
  status: SequenceStatus | null;
}

export function SequenceStatusChip({ status }: Readonly<SequenceStatusChipProps>) {
  const { color, isLive, label } = sequenceChip(status);

  return (
    <Chip color={color}>
      {isLive ? (
        <span aria-hidden="true" className="mr-0.25 size-1.75 rounded-full bg-success-dot" />
      ) : null}
      {label}
    </Chip>
  );
}
