// @vitest-environment happy-dom
import { queryKeys, routes } from "@huglead/shared/constants";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AnalyticsLoader } from "../../src/components/analytics/AnalyticsLoader";
import { FULL_CONSENT, writeConsentCookie } from "../../src/lib/consent";
import { mount, unmountAll, until } from "../support/dom";

const posthog = vi.hoisted(() => ({
  distinctId: "user-1",
  finishLoading: null as (() => void) | null,
  userState: "identified",
}));

vi.mock("next/navigation", () => ({ usePathname: () => routes.home }));
vi.mock("../../src/env/client", () => ({ clientEnv: { NEXT_PUBLIC_POSTHOG_KEY: "phc_test" } }));
vi.mock("posthog-js", () => ({
  default: {
    get_distinct_id: () => posthog.distinctId,
    get_property: () => posthog.userState,
    getSessionProperty: () => undefined,
    init: (_key: string, { loaded }: { loaded: () => void }) => {
      posthog.finishLoading = loaded;
    },
    register_for_session: () => undefined,
    reset: () => {
      posthog.distinctId = "anon-1";
      posthog.userState = "anonymous";
    },
    startSessionRecording: () => undefined,
    stopSessionRecording: () => undefined,
  },
}));

beforeEach(() => {
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => window.setTimeout(callback));
  vi.stubGlobal("cancelIdleCallback", (id: number) => window.clearTimeout(id));
});

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

it("forgets a customer whose session has ended as soon as analytics loads", async () => {
  writeConsentCookie(FULL_CONSENT);
  const queryClient = new QueryClient();
  queryClient.setQueryData(queryKeys.visitorSession(), null);

  mount(
    createElement(QueryClientProvider, { client: queryClient }, createElement(AnalyticsLoader)),
  );
  await until(() => expect(posthog.finishLoading).not.toBeNull());
  expect(posthog.distinctId).toBe("user-1");

  act(() => posthog.finishLoading?.());
  expect(posthog.distinctId).toBe("anon-1");
});
