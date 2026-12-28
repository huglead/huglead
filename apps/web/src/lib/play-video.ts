import { reportError } from "./error-reporting";

const INTERRUPTED_ERROR = "AbortError";
const EXPECTED_REFUSALS: ReadonlySet<string> = new Set(["NotAllowedError", "NotSupportedError"]);

export async function playVideo(video: Pick<HTMLVideoElement, "play">): Promise<boolean> {
  try {
    await video.play();
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === INTERRUPTED_ERROR) {
      return true;
    }

    if (!(err instanceof DOMException && EXPECTED_REFUSALS.has(err.name))) {
      reportError(err);
    }

    return false;
  }
}
