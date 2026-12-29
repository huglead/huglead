// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DisconnectAccountDialog } from "../../src/components/organizations/sending/DisconnectAccountDialog";
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";
import { buttonNamed, click, mount, press, unmountAll, wait } from "../support/dom";
import { ORGANIZATION_ID } from "../support/product-api";

const { mockToastError } = vi.hoisted(() => ({ mockToastError: vi.fn() }));

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_API_URL: "https://api.huglead.test" },
}));

vi.mock("sonner", () => ({ toast: { error: mockToastError } }));

function openDialog(answer: typeof fetch) {
  const onClose = vi.fn();
  mount(
    createElement(
      QueryClientProvider,
      { client: new QueryClient({ defaultOptions: { mutations: { networkMode: "always" } } }) },
      createElement(ApiClientProvider, {
        children: createElement(DisconnectAccountDialog, {
          connectionId: "1c1b3f5e-7a35-4b0e-9a53-6f0c5a4f2f10",
          kind: "email",
          onClose,
          organizationId: ORGANIZATION_ID,
        }),
        fetch: answer,
      }),
    ),
  );

  return onClose;
}

beforeEach(() => {
  vi.useFakeTimers();
  mockToastError.mockClear();
});

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

describe("DisconnectAccountDialog", () => {
  it("stays open on Escape while the request runs, so a failure is still told", async () => {
    const { promise, reject } = Promise.withResolvers<Response>();
    const onClose = openDialog(async () => promise);

    click(buttonNamed("Disconnect"));
    await wait(0);
    press("Escape");
    expect(onClose).not.toHaveBeenCalled();

    reject(new TypeError("Failed to fetch"));
    await wait(0);
    expect(mockToastError).toHaveBeenCalledOnce();

    press("Escape");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
