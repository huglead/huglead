// @vitest-environment happy-dom
import { time } from "@huglead/shared/constants";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientSessionGuard } from "../../src/providers/ClientSessionGuard";
import { mount, unmountAll, wait } from "../support/dom";

const { mockRedirect } = vi.hoisted(() => {
  vi.stubGlobal("fetch", async () => Response.json(null));
  return { mockRedirect: vi.fn() };
});

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));
vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
  RedirectType: { push: "push" },
  usePathname: () => window.location.pathname,
  useRouter: () => ({ refresh: vi.fn() }),
}));

const CONTENT = "/acme/free-content";
const CONTENT_RETURN = `${CONTENT}?state=s_1&status=connected&platform=LINKEDIN&accountId=acc_1`;
const SENDING_RETURN = "/acme/settings/sending?account_id=acc_1&state=s_1";

beforeEach(() => {
  vi.useFakeTimers();
  mockRedirect.mockClear();
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("coming back from a login after the session ended", () => {
  it.each([
    ["Social posts without the login", CONTENT_RETURN, CONTENT],
    ["the sending accounts with the login", SENDING_RETURN, SENDING_RETURN],
  ])("asks to sign in, then opens %s", async (_name, address, next) => {
    window.history.replaceState(null, "", address);
    mount(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(ClientSessionGuard, { children: null }),
      ),
    );
    await wait(time.ONE_SECOND);

    expect(mockRedirect).toHaveBeenCalledWith(`/login?next=${encodeURIComponent(next)}`, "push");
    expect(`${window.location.pathname}${window.location.search}`).toBe(next);
  });
});
