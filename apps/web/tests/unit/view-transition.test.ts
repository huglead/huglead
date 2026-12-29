// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { viewTransitionEnd } from "../../src/lib/view-transition";
import { playViewTransition } from "../support/view-transition";

const frames: FrameRequestCallback[] = [];

async function showFrame(): Promise<void> {
  frames.splice(0).forEach((frame) => frame(0));
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  frames.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("viewTransitionEnd", () => {
  it.each([
    ["the transition is over", (finish: () => void) => finish()],
    ["the wait is called off", (_: () => void, wait: AbortController) => wait.abort()],
  ])("waits frame by frame until %s", async (_, end) => {
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    const { finish } = playViewTransition();
    const wait = new AbortController();
    const onEnd = vi.fn();
    void viewTransitionEnd(wait.signal).then(onEnd);
    await showFrame();
    expect(onEnd).not.toHaveBeenCalled();

    end(finish, wait);
    await showFrame();
    expect(onEnd).toHaveBeenCalledOnce();
    expect(frames).toEqual([]);
  });

  it("doesn't wait in a browser that can't tell", async () => {
    vi.stubGlobal("CSS", { supports: () => false });
    playViewTransition();

    await expect(viewTransitionEnd(new AbortController().signal)).resolves.toBeUndefined();
  });
});
