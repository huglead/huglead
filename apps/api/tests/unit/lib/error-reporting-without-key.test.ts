import { afterEach, expect, it, vi } from "vitest";
import { env } from "../../../src/env.js";
import { reportError, reportMessage } from "../../../src/lib/error-reporting.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("prints the errors and warnings of an api without PostHog to its log, and sends nothing", () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

  expect(env).toMatchObject({ APP_ENV: "production", POSTHOG_KEY: undefined });
  reportError(new Error("the model is unknown"), { extra: { phase: "content_write_x" } });
  reportMessage("No try at a post could be used", "warning", { extra: { tries: ["refused"] } });

  expect(JSON.parse(String(error.mock.calls[0]?.[0]))).toMatchObject({
    message: "Error: the model is unknown",
    report: { phase: "content_write_x", service: "api" },
  });
  expect(JSON.parse(String(warn.mock.calls[0]?.[0]))).toMatchObject({
    message: "No try at a post could be used",
    report: { tries: ["refused"] },
  });
  expect(send).not.toHaveBeenCalled();
});
