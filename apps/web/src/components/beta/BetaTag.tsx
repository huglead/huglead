import { launchStage } from "@huglead/shared/constants";
import { Chip } from "@huglead/ui";

interface BetaTagProps {
  className?: string;
}

export function BetaTag({ className }: Readonly<BetaTagProps>) {
  return launchStage === "beta" ? (
    <Chip className={className} color="sky">
      Beta
    </Chip>
  ) : null;
}
