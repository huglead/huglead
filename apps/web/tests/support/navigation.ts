import { useSyncExternalStore } from "react";
import { vi } from "vitest";

const listeners = new Set<() => void>();

const notify = () => queueMicrotask(() => listeners.forEach((listener) => listener()));

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const router = {
  push: (href: string) => window.history.pushState(null, "", href),
  replace: (href: string) => window.history.replaceState(null, "", href),
};

export const navigation = {
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  usePathname: () => useSyncExternalStore(subscribe, () => window.location.pathname),
  useRouter: () => router,
  useSearchParams: () =>
    new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
};

export function followHistory(): void {
  const { history } = window;
  const pushState = history.pushState.bind(history);
  const replaceState = history.replaceState.bind(history);
  const behind: string[] = [];

  vi.spyOn(history, "pushState").mockImplementation((...input) => {
    behind.push(window.location.href);
    pushState(...input);
    notify();
  });
  vi.spyOn(history, "replaceState").mockImplementation((...input) => {
    replaceState(...input);
    notify();
  });
  vi.spyOn(history, "back").mockImplementation(() => {
    replaceState(null, "", behind.pop());
    notify();
  });
}
