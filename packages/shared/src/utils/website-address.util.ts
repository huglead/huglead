import { productLimits } from "../constants/product.constant.js";
import { hostWithoutWww } from "./host-name.util.js";
import { canBePublicAddress } from "./own-account.util.js";

const BEFORE_HOST = /^(?:https?:\/\/|[\s/\\])+/i;
const QUERY_OR_HASH = /[#?].*$/s;
const TRAILING_SLASHES = /(?<![\s/\\])[\s/\\]+$/;
const HOST = /^[^/\\]+/;

export function websiteAddress(text: string | null | undefined): string | null {
  if (text === null || text === undefined) {
    return null;
  }

  const address = text
    .replace(BEFORE_HOST, "")
    .replace(QUERY_OR_HASH, "")
    .replace(TRAILING_SLASHES, "")
    .replace(HOST, (host) => host.toLowerCase());

  return address.length <= productLimits.website.MAX_LENGTH && canBePublicAddress(address)
    ? address
    : null;
}

export function addressWithoutWww(address: string): string {
  return address.replace(HOST, (host) => hostWithoutWww({ hostname: host }));
}
