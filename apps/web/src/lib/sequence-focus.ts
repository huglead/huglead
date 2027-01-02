export function cardButton(stepId: string | null): HTMLElement | null {
  return stepId === null
    ? null
    : document.querySelector(`[data-step="${CSS.escape(stepId)}"] [aria-describedby]`);
}

export function addButton(placeId: string): HTMLElement | null {
  return document.querySelector(`[data-place="${CSS.escape(placeId)}"]`);
}

export function peopleButton(key: string): HTMLElement | null {
  return document.querySelector(`[data-people="${CSS.escape(key)}"]`);
}

export function isTextField(target: EventTarget | null): boolean {
  return target instanceof Element && target.matches("input, textarea, select");
}

export function stepIdAt(target: EventTarget | null): string | null {
  return target instanceof Element
    ? (target.closest("[data-step]")?.getAttribute("data-step") ?? null)
    : null;
}
