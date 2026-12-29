const ACTIVE = ":active-view-transition";

export function isViewTransitionActive(): boolean {
  return CSS.supports(`selector(${ACTIVE})`) && document.documentElement.matches(ACTIVE);
}

export async function viewTransitionEnd(signal: AbortSignal): Promise<void> {
  while (!signal.aborted && isViewTransitionActive()) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}
