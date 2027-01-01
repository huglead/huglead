import { UserPlusIcon } from "@heroicons/react/24/outline";
import { CARD_BODY_HEIGHT } from "../../../lib/sequence-layout";
import { CardTile } from "./CardTile";
import { CardFace, SequenceCard } from "./SequenceCard";

export const FIRST_CARD = "New lead";

export function FirstTile() {
  return (
    <CardTile className="bg-success-tint text-success-ink">
      <UserPlusIcon aria-hidden="true" />
    </CardTile>
  );
}

export function FirstCard() {
  return (
    <SequenceCard height={CARD_BODY_HEIGHT} x={0}>
      <CardFace name={FIRST_CARD} tile={<FirstTile />} timing={null} />
    </SequenceCard>
  );
}
