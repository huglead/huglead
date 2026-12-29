// @vitest-environment happy-dom
import { errors, httpStatus, time } from "@huglead/shared/constants";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSendingReturn } from "../../src/hooks/useSendingReturn";
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";
import { mount, unmountAll, wait } from "../support/dom";
import { ORGANIZATION_ID } from "../support/product-api";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const LOGIN = { accountId: "acc_1", state: "s_1" };

let returned: ReturnType<typeof useSendingReturn>;

function Returned() {
  returned = useSendingReturn(ORGANIZATION_ID);
  return null;
}

function comeBack(...refusals: Response[]): unknown[] {
  const confirmed: unknown[] = [];
  const answer: typeof fetch = async (_input, init) => {
    if (init?.method !== "POST") {
      return Response.json({ success: true, data: { status: "on", accounts: [] } });
    }

    confirmed.push(JSON.parse(String(init.body)));
    return refusals.shift() ?? Response.json({ success: true });
  };
  window.history.replaceState(
    null,
    "",
    `/acme/settings/sending?account_id=${LOGIN.accountId}&state=${LOGIN.state}`,
  );
  mount(
    createElement(
      QueryClientProvider,
      { client: new QueryClient({ defaultOptions: { mutations: { networkMode: "always" } } }) },
      createElement(ApiClientProvider, { children: createElement(Returned), fetch: answer }),
    ),
  );

  return confirmed;
}

function refusal(status: number, message: string): Response {
  return Response.json({ success: false, message }, { status });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("useSendingReturn", () => {
  it("confirms the login again when the feature looked off for a moment", async () => {
    const confirmed = comeBack(refusal(httpStatus.NOT_FOUND, errors.NOT_FOUND));

    await wait(0);
    expect(window.location.search).toBe("");
    expect(returned).toEqual({ isConfirming: true, problem: null });

    await wait(time.ONE_MINUTE);
    expect(returned).toEqual({ isConfirming: false, problem: null });
    expect(confirmed).toEqual([LOGIN, LOGIN]);
  });

  it("says at once that a login which is over didn't work", async () => {
    const confirmed = comeBack(refusal(httpStatus.CONFLICT, errors.CONFLICT));

    await wait(0);
    expect(returned).toEqual({ isConfirming: false, problem: "That didn't work. Try again." });
    expect(confirmed).toEqual([LOGIN]);
  });
});
