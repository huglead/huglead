import { UserIcon } from "@heroicons/react/24/outline";
import { Button, cn } from "@huglead/ui";
import { PeopleNumber } from "./PeopleNumber";

interface StepCountProps {
  className: string;
  count: number;
  onShow: () => void;
}

/** The button of the card says the same. This one is for the pointer. */
export function StepCount({ className, count, onShow }: Readonly<StepCountProps>) {
  return (
    <Button
      aria-hidden="true"
      className={cn(
        "group/count absolute bottom-2.5 left-full gap-0 transition-opacity duration-200",
        "before:w-3.5 before:border-t-[1.5px] before:border-dashed before:border-canvas-line",
        className,
      )}
      color="strong"
      onClick={onShow}
      tabIndex={-1}
      touchTarget={false}
      variant="bare"
    >
      <span
        className={cn(
          "inline-flex h-6.5 min-w-10.5 items-center gap-1 rounded-full pr-2.25 pl-1.75",
          "text-sm/4.5 font-medium transition-colors duration-150",
          count === 0
            ? cn(
                "bg-bg-control text-fg-faint inset-ring inset-ring-border-strong",
                "group-hover/count:bg-bg-control-hover",
              )
            : "bg-accent-tint text-accent-ink group-hover/count:bg-accent-tint-hover",
        )}
      >
        <UserIcon className="size-3.5 shrink-0" />
        <PeopleNumber count={count} />
      </span>
    </Button>
  );
}
