const ANSWERS = ["pointerdown", "keydown", "focusin"] as const;

export function onAnswer(callback: () => void, signal: AbortSignal): void {
  for (const type of ANSWERS) {
    window.addEventListener(type, callback, { passive: true, signal });
  }
}
