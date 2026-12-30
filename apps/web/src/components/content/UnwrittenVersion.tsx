import type { ContentNetwork } from "@huglead/shared/dtos";
import { Button, Text } from "@huglead/ui";
import { CONTENT_NETWORK_NAMES } from "../../lib/content-accounts";

interface UnwrittenVersionProps {
  goesOutWithout: boolean;
  hasFailed: boolean;
  isStarting: boolean;
  mayWrite: boolean;
  network: ContentNetwork;
  onWrite: () => void;
}

export function UnwrittenVersion({
  goesOutWithout,
  hasFailed,
  isStarting,
  mayWrite,
  network,
  onWrite,
}: Readonly<UnwrittenVersionProps>) {
  const name = CONTENT_NETWORK_NAMES[network];
  const reason = hasFailed
    ? `Huglead couldn't write the ${name} version.`
    : `There is no ${name} version yet.`;

  return (
    <div className="flex min-h-60 flex-1 flex-col items-center justify-center gap-3.5 rounded-control p-5 text-center ring ring-border">
      <Text
        className="text-row/5.25 text-balance text-fg-soft"
        role={hasFailed ? "alert" : undefined}
      >
        {reason}
        {goesOutWithout ? " The post goes out without it." : null}
      </Text>
      <Button
        color="neutral"
        disabled={!mayWrite}
        onClick={onWrite}
        status={isStarting ? "pending" : "idle"}
        variant="outline"
      >
        {hasFailed ? "Try again" : `Write the ${name} version`}
      </Button>
    </div>
  );
}
