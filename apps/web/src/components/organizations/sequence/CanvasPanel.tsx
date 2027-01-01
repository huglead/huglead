import { CloseButton, cn } from "@huglead/ui";
import type { ReactNode, Ref } from "react";

interface CanvasPanelProps {
  children: ReactNode;
  footer?: ReactNode;
  header: ReactNode;
  isTall?: boolean;
  label: string;
  onClose: () => void;
  ref?: Ref<HTMLElement>;
}

/** Beside the cards, and a sheet over them on a phone. */
export function CanvasPanel({
  children,
  footer = null,
  header,
  isTall = false,
  label,
  onClose,
  ref,
}: Readonly<CanvasPanelProps>) {
  return (
    <aside
      aria-label={label}
      className={cn(
        "absolute top-3 right-3 z-20 flex w-[min(23.5rem,50%-0.75rem)]",
        isTall ? "bottom-3" : "max-h-[calc(100%-1.5rem)]",
        "flex-col overflow-hidden rounded-dialog bg-bg-dialog shadow-popover outline-none",
        "animate-panel-in max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:h-[62%]",
        "max-sm:max-h-none max-sm:w-auto max-sm:rounded-b-none",
      )}
      ref={ref}
      tabIndex={-1}
    >
      <header className="flex shrink-0 items-center gap-3 py-3 pr-3 pl-4">
        {header}
        <CloseButton onClick={onClose} />
      </header>
      <div className="min-h-0 scrollbar-subtle flex-1 overflow-y-auto px-4 pt-1 pb-4.5">
        {children}
      </div>
      {footer === null ? null : (
        <footer className="flex shrink-0 items-center gap-1 border-t border-border bg-bg-dialog-footer px-3 py-2.5">
          {footer}
        </footer>
      )}
    </aside>
  );
}
