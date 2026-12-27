import type { SignalSource } from "@huglead/shared/dtos";
import { sourceNames } from "../../lib/lead-labels";
import { signalSourceIcons } from "./signal-source-icons";

interface SourceIconProps {
  source: SignalSource;
}

export function SourceIcon({ source }: Readonly<SourceIconProps>) {
  const Icon = signalSourceIcons[source];

  return (
    <span aria-label={`Found on ${sourceNames[source]}`} className="flex shrink-0" role="img">
      <Icon className="size-3.5" />
    </span>
  );
}
