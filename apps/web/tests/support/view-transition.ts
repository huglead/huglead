import { vi } from "vitest";

const ACTIVE = ":active-view-transition";

interface PlayedTransition {
  finish: () => void;
}

export function playViewTransition(): PlayedTransition {
  const root = document.documentElement;
  const matches = root.matches.bind(root);
  let isActive = true;

  vi.spyOn(root, "matches").mockImplementation((selector) =>
    selector === ACTIVE ? isActive : matches(selector),
  );

  return {
    finish: () => {
      isActive = false;
    },
  };
}
