import type { ReactNode } from "react";
import { CardPageFrame } from "../layouts/CardPageFrame";
import type { SceneStep } from "../living-range/steps";

interface InviteShellProps {
  children: ReactNode;
  step: SceneStep;
}

export function InviteShell({ children, step }: Readonly<InviteShellProps>) {
  return <CardPageFrame step={step}>{children}</CardPageFrame>;
}
