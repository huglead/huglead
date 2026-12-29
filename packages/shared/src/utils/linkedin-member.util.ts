import { hostWithoutWww, isOnDomain } from "./host-name.util.js";
import { LINKEDIN_HOST } from "./own-account.util.js";
import { parseUrl } from "./parse-url.util.js";

const PROFILE_PATH = /^\/in\/([^/]+)\/?$/i;
const NOT_A_MEMBER = /^me$|\//i;

function decoded(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

export function linkedinMember(address: string): string | null {
  const url = parseUrl(address);

  if (
    url === null ||
    !/^https?:$/.test(url.protocol) ||
    !isOnDomain(hostWithoutWww(url), LINKEDIN_HOST)
  ) {
    return null;
  }

  const [, part] = PROFILE_PATH.exec(url.pathname) ?? [];
  const member = part === undefined ? null : decoded(part);

  return member === null || NOT_A_MEMBER.test(member) ? null : member;
}
