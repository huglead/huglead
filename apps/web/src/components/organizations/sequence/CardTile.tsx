import { cn } from "@huglead/ui";
import type { ReactNode } from "react";

export type CardTileSize = "md" | "sm";

const SIZES: Readonly<Record<CardTileSize, string>> = {
  md: cn("size-8 [&>svg]:size-4.75"),
  sm: cn("size-7 [&>svg]:size-4"),
};

interface CardTileProps {
  children: ReactNode;
  className: string;
  size?: CardTileSize;
}

export function CardTile({ children, className, size = "md" }: Readonly<CardTileProps>) {
  return (
    <span
      className={cn("grid shrink-0 place-items-center rounded-control-sm", SIZES[size], className)}
    >
      {children}
    </span>
  );
}
