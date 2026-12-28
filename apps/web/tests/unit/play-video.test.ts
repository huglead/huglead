import { afterEach, describe, expect, it, vi } from "vitest";
import { reportError } from "../../src/lib/error-reporting";
import { playVideo } from "../../src/lib/play-video";

vi.mock("../../src/lib/error-reporting");

const play = vi.fn<() => Promise<void>>();

describe("playVideo", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("answers true once the video plays", async () => {
    play.mockResolvedValueOnce();

    await expect(playVideo({ play })).resolves.toBe(true);
  });

  it("answers true when a pause or a removal interrupts the start", async () => {
    play.mockRejectedValueOnce(new DOMException("Interrupted by pause().", "AbortError"));

    await expect(playVideo({ play })).resolves.toBe(true);
    expect(reportError).not.toHaveBeenCalled();
  });

  it.each([
    ["the browser blocks autoplay, as an iPhone saving its battery does", "NotAllowedError"],
    ["the file does not load", "NotSupportedError"],
  ])("answers false without a report when %s", async (_case, name) => {
    play.mockRejectedValueOnce(new DOMException("Refused.", name));

    await expect(playVideo({ play })).resolves.toBe(false);
    expect(reportError).not.toHaveBeenCalled();
  });

  it("answers false and reports any other failure", async () => {
    const failure = new Error("decoder crashed");
    play.mockRejectedValueOnce(failure);

    await expect(playVideo({ play })).resolves.toBe(false);
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure);
  });
});
