import type { SequenceStatus } from "@huglead/shared/dtos";
import { Chip } from "@huglead/ui";
import { type HeldChannels, sequenceChip } from "../../../lib/sequences";

interface SequenceStatusChipProps {
  held: HeldChannels;
  status: SequenceStatus | null;
}

export function SequenceStatusChip({ held, status }: Readonly<SequenceStatusChipProps>) {
  const { color, isLive, label } = sequenceChip(status, held);

  return (
    <Chip color={color}>
      {isLive ? (
        <span aria-hidden="true" className="mr-0.25 size-1.75 rounded-full bg-success-dot" />
      ) : null}
      {label}
    </Chip>
  );
}
