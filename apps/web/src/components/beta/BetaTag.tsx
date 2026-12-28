import { launchStage } from "@huglead/shared/constants";
import { Chip, type ChipProps } from "@huglead/ui";

interface BetaTagProps {
  className?: string;
  color?: ChipProps["color"];
}

export function BetaTag({ className, color = "sky" }: Readonly<BetaTagProps>) {
  return launchStage === "beta" ? (
    <Chip className={className} color={color}>
      Beta
    </Chip>
  ) : null;
}
