"use client";

import type { ReactNode } from "react";
import { useVisitorSession } from "../../hooks/useVisitorSession";

interface VisitorSwitchProps {
  signedIn: ReactNode;
  signedOut: ReactNode;
}

export function VisitorSwitch({ signedIn, signedOut }: Readonly<VisitorSwitchProps>) {
  useVisitorSession();

  return (
    <>
      <span className="contents in-data-signed-in:hidden">{signedOut}</span>
      <span className="hidden in-data-signed-in:contents">{signedIn}</span>
    </>
  );
}
