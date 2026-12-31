import { EnvelopeIcon, PencilSquareIcon, UserPlusIcon } from "@heroicons/react/24/outline";
import { ActionHint, Button, cn } from "@huglead/ui";
import type { ContactSlot as Slot } from "../../lib/lead-contact";
import { LoadingRing } from "../LoadingRing";

interface ContactSlotProps {
  isCrowded: boolean;
  isNarrow: boolean;
  isSearching: boolean;
  onEdit: () => void;
  onFind: () => void;
  slot: Slot;
}

const SLOT_ICONS: Record<Slot["icon"], typeof EnvelopeIcon> = {
  add: PencilSquareIcon,
  company: UserPlusIcon,
  person: EnvelopeIcon,
};

const SHORT_LABEL = 4;

export function ContactSlot({
  isCrowded,
  isNarrow,
  isSearching,
  onEdit,
  onFind,
  slot: { action, hint, icon, isAnswer, label, name, shortLabel },
}: Readonly<ContactSlotProps>) {
  const Icon = SLOT_ICONS[icon];
  const text = isNarrow ? shortLabel : label;
  const showsIcon = isSearching || !isCrowded || text.length <= SHORT_LABEL;

  return (
    <ActionHint hint={hint} showsOnPress={action === null}>
      <Button
        aria-busy={isSearching || undefined}
        aria-haspopup={action === "edit" ? "dialog" : undefined}
        aria-label={name}
        className={cn("pointer-coarse:before:w-full", isCrowded ? "px-1.5" : "")}
        color={isAnswer ? "neutral" : "primary"}
        onClick={() => {
          if (action === "edit") {
            onEdit();
          } else if (action === "find") {
            onFind();
          }
        }}
        size="compact"
        softDisabled={action === null}
        variant="tint"
      >
        {showsIcon ? (
          <span className="grid size-4 shrink-0 place-items-center">
            {isSearching ? <LoadingRing size="xs" tone="current" /> : <Icon aria-hidden="true" />}
          </span>
        ) : null}
        {text}
      </Button>
    </ActionHint>
  );
}
