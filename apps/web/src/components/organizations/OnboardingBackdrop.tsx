import { Peaks } from "@huglead/ui";

// Fixed, so that it stays put while steps of different heights follow each other.
export function OnboardingBackdrop() {
  return (
    <Peaks className="fixed bottom-0 left-1/2 -z-10 w-full min-w-360 -translate-x-1/2 max-sm:hidden" />
  );
}
