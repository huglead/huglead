"use client";

import { type ReactNode, ViewTransition } from "react";
import { isSafari } from "../../lib/is-safari";
import { sharedOnTheWayToAuth } from "./to-auth.constant";

interface SharedLogoProps {
  children: ReactNode;
}

export function SharedLogo({ children }: Readonly<SharedLogoProps>) {
  return (
    <ViewTransition default="none" name="logo" share={isSafari() ? "none" : sharedOnTheWayToAuth}>
      {children}
    </ViewTransition>
  );
}
