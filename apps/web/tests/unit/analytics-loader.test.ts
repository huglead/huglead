// @vitest-environment happy-dom
import { routes } from "@huglead/shared/constants";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AnalyticsLoader } from "../../src/components/analytics/AnalyticsLoader";
import { authClient } from "../../src/lib/auth-client";
import { startPosthogRuntime } from "../../src/lib/posthog-runtime";
import { mount, unmountAll } from "../support/dom";

vi.mock("next/navigation", () => ({ usePathname: () => routes.home }));
vi.mock("../../src/env/client", () => ({ clientEnv: { NEXT_PUBLIC_POSTHOG_KEY: "phc_test" } }));
vi.mock("../../src/lib/posthog-runtime", () => ({ startPosthogRuntime: vi.fn() }));
vi.mock("../../src/lib/auth-client", () => ({
  authClient: { getSession: vi.fn(() => Promise.resolve({ data: null, error: null })) },
}));

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

it("checks a returning customer's session at once, with no code left to load", async () => {
  const start = vi.mocked(startPosthogRuntime);

  mount(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(AnalyticsLoader),
    ),
  );
  await act(() => vi.runOnlyPendingTimersAsync());
  await act(() => vi.runOnlyPendingTimersAsync());
  await vi.dynamicImportSettled();
  expect(start).toHaveBeenCalledOnce();
  expect(authClient.getSession).not.toHaveBeenCalled();

  act(() => start.mock.calls[0]?.[0].onIdentifiedChange(true));
  expect(authClient.getSession).toHaveBeenCalledOnce();
});
