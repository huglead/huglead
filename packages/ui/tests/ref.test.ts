import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { attachRef } from "../src/ref.js";

describe("attachRef", () => {
  it("calls a callback ref with the value, and with null afterwards", () => {
    const ref = vi.fn<(value: string | null) => void>();
    const detach = attachRef(ref, "node");

    expect(ref.mock.calls).toEqual([["node"]]);
    detach();
    expect(ref.mock.calls).toEqual([["node"], [null]]);
  });

  it("runs the clean-up a callback ref asked for instead", () => {
    const cleanUp = vi.fn();
    const ref = vi.fn(() => cleanUp);

    attachRef(ref, "node")();

    expect(ref).toHaveBeenCalledExactlyOnceWith("node");
    expect(cleanUp).toHaveBeenCalledOnce();
  });

  it("sets the current value of an object ref until it is let go", () => {
    const ref = createRef<string>();
    const detach = attachRef(ref, "node");

    expect(ref.current).toBe("node");
    detach();
    expect(ref.current).toBeNull();
  });

  it("ignores a missing ref", () => {
    expect(() => {
      attachRef<string>(undefined, "node")();
      attachRef<string>(null, "node")();
    }).not.toThrow();
  });
});
