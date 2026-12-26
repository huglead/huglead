import { imageOrigins, type ImageSource } from "../constants/cdn.constant.js";

const MAX_LENGTH = 2048;

// The addresses come from vendors, so one that isn't on a known host is no picture.
export function externalImageSrc(
  image: string | null | undefined,
  sources: readonly ImageSource[],
): string | null {
  const url = URL.parse(image ?? "");
  const isKnown =
    url?.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    url.href.length <= MAX_LENGTH &&
    sources.some((source) => imageOrigins[source] === url.origin);

  return isKnown ? url.href : null;
}
