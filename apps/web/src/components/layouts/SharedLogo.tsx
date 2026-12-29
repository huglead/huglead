"use client";

import { type ReactNode, ViewTransition } from "react";
import { sharedOnTheWayToAuth } from "./to-auth.constant";

interface SharedLogoProps {
  children: ReactNode;
}

export function SharedLogo({ children }: Readonly<SharedLogoProps>) {
  return (
    <ViewTransition default="none" name="logo" share={sharedOnTheWayToAuth}>
      {children}
    </ViewTransition>
  );
}
