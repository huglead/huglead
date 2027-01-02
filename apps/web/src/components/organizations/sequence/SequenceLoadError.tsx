import type { CampaignDto } from "@huglead/shared/dtos";
import { LoadErrorRetry } from "../../LoadErrorRetry";
import { SequenceFrame } from "./SequenceFrame";

interface SequenceLoadErrorProps {
  campaign: CampaignDto | null;
  onRetry: () => void;
}

export function SequenceLoadError({ campaign, onRetry }: Readonly<SequenceLoadErrorProps>) {
  return (
    <SequenceFrame campaign={campaign}>
      <div className="p-3.5">
        <LoadErrorRetry message="We couldn't load this page." onRetry={onRetry} />
      </div>
    </SequenceFrame>
  );
}
