// @vitest-environment happy-dom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectAccountDialog } from "../../src/components/organizations/sending/ConnectAccountDialog";
import { mount, press, unmountAll } from "../support/dom";

afterEach(unmountAll);

function escapeFrom(isLeaving: boolean) {
  const onClose = vi.fn();
  mount(
    createElement(ConnectAccountDialog, { isLeaving, kind: "email", onClose, onConnect: vi.fn() }),
  );
  press("Escape");

  return onClose;
}

describe("ConnectAccountDialog", () => {
  it("closes on Escape until the browser is on its way to Unipile", () => {
    expect(escapeFrom(false)).toHaveBeenCalledOnce();
    unmountAll();
    expect(escapeFrom(true)).not.toHaveBeenCalled();
  });
});
