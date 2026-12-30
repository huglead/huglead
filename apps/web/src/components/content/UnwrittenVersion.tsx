import type { WrittenNetwork } from "@huglead/shared/constants";
import { Button, Text } from "@huglead/ui";
import { CONTENT_NETWORK_NAMES } from "../../lib/content-accounts";

interface UnwrittenVersionProps {
  hasFailed: boolean;
  isStarting: boolean;
  network: WrittenNetwork;
  onWrite: () => void;
}

export function UnwrittenVersion({
  hasFailed,
  isStarting,
  network,
  onWrite,
}: Readonly<UnwrittenVersionProps>) {
  const version = `the ${CONTENT_NETWORK_NAMES[network]} version`;

  return (
    <div className="flex min-h-60 flex-1 flex-col items-center justify-center gap-3.5 rounded-control p-5 text-center ring ring-border">
      {hasFailed ? (
        <Text className="text-row/5.25 text-balance text-fg-soft" role="alert">
          Huglead couldn&apos;t write {version}.
        </Text>
      ) : null}
      <Button
        color="neutral"
        onClick={onWrite}
        status={isStarting ? "pending" : "idle"}
        variant="outline"
      >
        {hasFailed ? "Try again" : `Write ${version}`}
      </Button>
    </div>
  );
}
