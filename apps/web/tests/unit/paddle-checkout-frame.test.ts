// @vitest-environment happy-dom
import type { CheckoutOpenOptions, PaddleSetupOptions } from "@paddle/paddle-js";
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PaddleCheckoutFrame } from "../../src/components/paddle/PaddleCheckoutFrame";
import { useThemeSync } from "../../src/hooks/useTheme";
import { storageKeys } from "../../src/lib/storage-keys";
import { mount, unmountAll } from "../support/dom";

const paddle = vi.hoisted(() => {
  const setup: Pick<PaddleSetupOptions, "eventCallback"> = {};
  return setup;
});

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_PADDLE_CLIENT_TOKEN: "test_token",
    NEXT_PUBLIC_PADDLE_ENVIRONMENT: "sandbox",
  },
}));

vi.mock("@paddle/paddle-js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@paddle/paddle-js")>()),
  initializePaddle: async ({ eventCallback }: PaddleSetupOptions) => {
    paddle.eventCallback = eventCallback;

    return {
      Checkout: {
        close: () => checkoutFrames().forEach((frame) => frame.remove()),
        open: ({ settings }: CheckoutOpenOptions) => {
          document
            .querySelector(`.${settings?.frameTarget}`)
            ?.append(document.createElement("article"));
        },
      },
    };
  },
}));

function checkoutFrames(): HTMLElement[] {
  return [...document.querySelectorAll("article")];
}

function chooseInAnotherTab(newValue: string): void {
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: storageKeys.theme, newValue }));
  });
}

afterEach(unmountAll);

describe("an open Paddle checkout", () => {
  it("stays open when the page's theme changes, and still completes", async () => {
    const { CheckoutEventNames } = await import("@paddle/paddle-js");
    const onCompleted = vi.fn();
    localStorage.setItem(storageKeys.theme, "dark");

    function Page() {
      useThemeSync();
      return createElement(PaddleCheckoutFrame, { onCompleted, transactionId: "txn_1" });
    }

    mount(createElement(Page));
    await act(() => vi.dynamicImportSettled());

    const [frame] = checkoutFrames();
    expect(document.documentElement.dataset["theme"]).toBe("dark");
    expect(frame).toBeDefined();

    chooseInAnotherTab("light");

    expect(document.documentElement.dataset["theme"]).toBe("light");
    expect(checkoutFrames()).toHaveLength(1);
    expect(checkoutFrames()[0]).toBe(frame);

    paddle.eventCallback?.({ name: CheckoutEventNames.CHECKOUT_COMPLETED });
    expect(onCompleted).toHaveBeenCalledOnce();
  });
});
