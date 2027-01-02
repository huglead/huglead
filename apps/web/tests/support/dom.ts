import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";

const mounted = new Set<Root>();

export function mount(node: ReactNode): HTMLElement {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Reflect.set(document, "fonts", new EventTarget());
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted.add(root);
  act(() => root.render(node));

  return container;
}

export function unmountAll(): void {
  for (const root of mounted) {
    act(() => root.unmount());
  }

  mounted.clear();
  document.body.replaceChildren();
}

const LINE_PX = 20;

export function layOutText(charactersPerLine: number): void {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    const lines = this.textContent
      .split("\n")
      .map((line) => Math.max(1, Math.ceil(line.length / charactersPerLine)));

    return LINE_PX * lines.reduce((sum, count) => sum + count, 0);
  });
}

export function preferReducedMotion(): void {
  vi.spyOn(window, "matchMedia").mockImplementation((media) =>
    Object.assign(new EventTarget(), {
      addListener: vi.fn(),
      matches: media.includes("reduce"),
      media,
      onchange: null,
      removeListener: vi.fn(),
    }),
  );
}

export function buttonNamed(name: string, within: ParentNode = document): HTMLButtonElement {
  const found = [...within.querySelectorAll("button")].find(
    (button) => (button.getAttribute("aria-label") ?? button.textContent) === name,
  );

  if (found === undefined) {
    throw new Error(`No button "${name}"`);
  }

  return found;
}

export function shownTab(): { name: string | undefined; panel: string | undefined } {
  const tab = document.querySelector('[role="tab"][aria-selected="true"]');
  const panel = document.getElementById(tab?.getAttribute("aria-controls") ?? "");

  return { name: tab?.textContent, panel: panel?.textContent };
}

export function inputNamed(name: string): HTMLInputElement {
  const found = document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);

  if (found === null) {
    throw new Error(`No input "${name}"`);
  }

  return found;
}

export function labelledInput(label: string): HTMLInputElement {
  const found = [...document.querySelectorAll("input")].find((input) =>
    [...(input.labels ?? [])].some(({ textContent }) => textContent.replace("*", "") === label),
  );

  if (found === undefined) {
    throw new Error(`No input labelled "${label}"`);
  }

  return found;
}

export function radioNamed(name: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((radio) =>
    (radio.closest("label") ?? radio).textContent.includes(name),
  );

  if (found === undefined) {
    throw new Error(`No choice "${name}"`);
  }

  return found;
}

export function chooseRadio(name: string): void {
  const found = radioNamed(name);

  act(() => {
    found.focus();
    found.click();
  });
}

export function click(button: HTMLElement): void {
  act(() => {
    button.focus();
    button.click();
  });
}

const FOCUSABLE = "a[href], button, input, select, textarea, [tabindex]";

const HELD_MS = 90;

function focusOnPress(target: HTMLElement): void {
  const focusable = target.closest<HTMLElement>(FOCUSABLE);

  if (focusable !== null) {
    focusable.focus();
  } else if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
}

export async function clickWithMouse(target: HTMLElement, heldMs = HELD_MS): Promise<void> {
  const pointer = { bubbles: true, button: 0, cancelable: true };

  act(() => {
    target.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, pointerType: "mouse" }));

    if (target.dispatchEvent(new MouseEvent("mousedown", pointer))) {
      focusOnPress(target);
    }
  });
  await wait(heldMs);
  act(() => {
    target.dispatchEvent(new MouseEvent("mouseup", pointer));
    target.click();
    target.closest("label")?.control?.focus();
  });
  await wait(0);
}

export async function leaveField(): Promise<void> {
  act(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  await wait(0);
}

export async function leaveWindow(): Promise<void> {
  act(() => {
    document.activeElement?.dispatchEvent(new FocusEvent("blur"));
    document.activeElement?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    window.dispatchEvent(new Event("blur"));
  });
  await wait(0);
}

export function pressPointer(target: HTMLElement, button = 0): void {
  act(() => {
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button }));
    target.focus();
  });
}

export function endPointer(target: HTMLElement, type: "mouseup" | "pointercancel"): void {
  act(() => {
    target.dispatchEvent(new Event(type, { bubbles: true }));
  });
}

export function afterTimers(): Promise<void> {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
}

export function until(isShown: () => void): Promise<void> {
  return vi.waitFor(async () => {
    await afterTimers();
    isShown();
  });
}

export function wait(ms: number): Promise<void> {
  return act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

export function typeInto(input: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const { prototype } =
    input instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;

  act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

export function press(key: string, modifiers: KeyboardEventInit = {}): void {
  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { ...modifiers, bubbles: true, cancelable: true, key }),
    );
  });
}

function labelText(element: HTMLElement): string | null {
  const label = document.getElementById(element.getAttribute("aria-labelledby") ?? "");

  if (label === null) {
    return null;
  }

  const spoken = document.createElement("span");
  spoken.innerHTML = label.innerHTML;
  spoken.querySelectorAll("[aria-hidden]").forEach((hidden) => hidden.remove());

  return spoken.textContent.trim();
}

export function groupNamed(name: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[role="group"]')].find(
    (group) => labelText(group) === name,
  );

  if (found === undefined) {
    throw new Error(`No group "${name}"`);
  }

  return found;
}

export function switchNamed(name: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>('button[role="switch"]')].find(
    (toggle) => labelText(toggle) === name,
  );

  if (found === undefined) {
    throw new Error(`No switch "${name}"`);
  }

  return found;
}

export function removableNames(within: ParentNode = document): string[] {
  return [...within.querySelectorAll("button[aria-label^='Remove ']")].map(
    (button) => button.getAttribute("aria-label")?.replace("Remove ", "") ?? "",
  );
}
