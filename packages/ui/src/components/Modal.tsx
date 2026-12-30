"use client";

import { XMarkIcon } from "@heroicons/react/24/outline";
import type { ReactNode } from "react";
import type { ExitMotion } from "../hooks/useExitMotion.js";
import { EASE_QUICK } from "../motion.js";
import { cn } from "../utils.js";
import { ButtonIcon } from "./ButtonIcon.js";
import { DialogOverlay } from "./DialogOverlay.js";

interface ModalProps {
  children: ReactNode;
  height?: string;
  labelledBy?: string;
  onClose: () => void;
  screenOnPhone?: boolean;
  width?: string;
}

const MODAL_EXIT: ExitMotion = {
  easing: EASE_QUICK,
  panel: [{ opacity: 0, transform: "translateY(4px) scale(0.98)" }],
  panelMs: 150,
};

export function Modal({
  children,
  height,
  labelledBy,
  onClose,
  screenOnPhone = false,
  width = "max-w-3xl",
}: Readonly<ModalProps>) {
  return (
    <DialogOverlay
      className={cn("items-center justify-center p-4 sm:p-6", screenOnPhone ? "max-lg:p-0" : "")}
      exit={MODAL_EXIT}
      labelledBy={labelledBy}
      onClose={onClose}
      panelClassName={cn(
        "max-h-[90dvh] animate-modal-in rounded-dialog",
        height,
        width,
        screenOnPhone
          ? "max-lg:size-full max-lg:max-h-none max-lg:max-w-none max-lg:rounded-none"
          : "",
      )}
    >
      {children}
    </DialogOverlay>
  );
}

interface CloseButtonProps {
  className?: string;
  disabled?: boolean;
  onClick: () => void;
}

export function CloseButton({ className, disabled = false, onClick }: Readonly<CloseButtonProps>) {
  return (
    <ButtonIcon aria-label="Close" className={className} disabled={disabled} onClick={onClick}>
      <XMarkIcon aria-hidden="true" className="size-4" />
    </ButtonIcon>
  );
}
