import type { AvatarMediaType } from "@huglead/shared/constants";

const PNG_START = "89504e470d0a1a0a";
const JPEG_START = "ffd8ff";

/** What the bytes are, whatever the server calls them. */
export function imageTypeOf(image: Buffer): AvatarMediaType | null {
  const start = image.toString("hex", 0, PNG_START.length / 2);

  if (start === PNG_START) {
    return "image/png";
  }

  if (start.startsWith(JPEG_START)) {
    return "image/jpeg";
  }

  const isWebp =
    image.toString("latin1", 0, 4) === "RIFF" && image.toString("latin1", 8, 12) === "WEBP";
  return isWebp ? "image/webp" : null;
}
