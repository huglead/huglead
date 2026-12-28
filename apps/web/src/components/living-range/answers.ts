const ANSWERS = ["pointerdown", "keydown", "focusin"] as const;

/** Calls back whenever someone clicks, types or focuses a field. */
export function onAnswer(callback: () => void, signal: AbortSignal): void {
  for (const type of ANSWERS) {
    window.addEventListener(type, callback, { passive: true, signal });
  }
}
