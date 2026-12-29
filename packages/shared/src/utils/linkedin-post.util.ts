import { hostWithoutWww, isOnDomain } from "./host-name.util.js";
import { LINKEDIN_HOST } from "./own-account.util.js";
import { parseUrl } from "./parse-url.util.js";

const POST_IN_PATH = /^\/posts\/[^/]*[-_](activity|ugcPost)-(\d+)(?:-[\w-]{1,6})?\/?$/;
const POST_IN_URN = /\/urn:li:(activity|ugcPost):(\d+)\/?$/;
const COMMENT_IN_QUERY = /(?:comment|reply)urn$/i;
const MENTION = /@\S/;

export function linkedinPostId(address: string): string | null {
  const url = parseUrl(address);

  if (
    url === null ||
    !/^https?:$/.test(url.protocol) ||
    !isOnDomain(hostWithoutWww(url), LINKEDIN_HOST) ||
    [...url.searchParams.keys()].some((name) => COMMENT_IN_QUERY.test(name))
  ) {
    return null;
  }

  const path = url.pathname.replaceAll(/%3a/gi, ":");
  const [, type, id] = POST_IN_PATH.exec(path) ?? POST_IN_URN.exec(path) ?? [];

  return type === undefined || id === undefined ? null : `${type}:${id}`;
}

export function isSameLinkedinPost(left: string, right: string): boolean {
  const id = linkedinPostId(left);
  return id !== null && id === linkedinPostId(right);
}

export function mayPostComment(address: string, text: string): boolean {
  return linkedinPostId(address) !== null && !MENTION.test(text);
}
