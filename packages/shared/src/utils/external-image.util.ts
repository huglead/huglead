import { imageOrigins, type ImageSource } from "../constants/cdn.constant.js";
import { parseUrl } from "./parse-url.util.js";

const MAX_LENGTH = 2048;

export function externalImageSrc(
  image: string | null | undefined,
  sources: readonly ImageSource[],
): string | null {
  const url = parseUrl(image ?? "");
  const isKnown =
    url?.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    url.href.length <= MAX_LENGTH &&
    sources.some((source) => imageOrigins[source] === url.origin);

  return isKnown ? url.href : null;
}

export function isSvgImage(image: string): boolean {
  return parseUrl(image)?.pathname.toLowerCase().endsWith(".svg") ?? false;
}
