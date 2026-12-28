const CHECKOUT_STEPS: ReadonlySet<string> = new Set(["address", "payment"]);
const LOADING_STEP = "customer";

export interface OnboardingProgressState {
  count: number;
  position: number;
}

export function onboardingProgress(
  step: string,
  steps: readonly string[],
): OnboardingProgressState | null {
  const counted = steps.filter((candidate) => candidate !== LOADING_STEP);

  if (counted.length === 1 || counted.every((candidate) => CHECKOUT_STEPS.has(candidate))) {
    return null;
  }

  const reached = steps.slice(0, steps.indexOf(step) + 1);
  const position = reached.filter((candidate) => candidate !== LOADING_STEP).length;

  return { count: counted.length, position };
}
