import type { AvatarMediaType } from "@huglead/shared/constants";

const STARTS: Record<AvatarMediaType, Buffer> = {
  "image/jpeg": Buffer.from("ffd8ffe0", "hex"),
  "image/png": Buffer.from("89504e470d0a1a0a", "hex"),
  "image/webp": Buffer.from("RIFF\0\0\0\0WEBP", "latin1"),
};

export function imageBytes(mediaType: AvatarMediaType, size = 16): Buffer {
  const bytes = Buffer.alloc(size);
  STARTS[mediaType].copy(bytes);

  return bytes;
}
