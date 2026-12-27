import { personProfileAt, type PersonProfile } from "@huglead/shared/utils";
import { reportError } from "../../lib/error-reporting.js";
import { firstRedirectOf } from "../../lib/web/public-fetch.js";
import { cleanUntrustedField } from "../untrusted-text.js";
import { parseWebUrl } from "../web-url.js";

const SHORT_LINK = /(?<![\w.-])(?:https?:\/\/)?t\.co\/\w+/gi;
const SCHEME = /^(?:https?:\/\/)?/i;
const LINK = /(?<!\w)(?:https?:\/\/(?:www\.)?|www\.)(\S+)/gi;
const LAST_SLASH = /\/(?=[)\],.;:!?'"\u2026]*$)/;
const WHITESPACE = /\s+/g;

const PROFILE_ADDRESS =
  /(?<![\w.@/-])(?:https?:\/\/)?(?:(?:[a-z]{2,3}|mobile)\.)?(?:linkedin\.com\/in\/[\p{L}\p{M}\p{N}%_-]+|(?:twitter|x)\.com\/@?\w{1,15}(?!\w))/giu;

export type ResolveLink = (shortLink: string) => Promise<string | null>;

export function plainBio(text: string | null | undefined): string | null {
  const plain = (text ?? "")
    .replace(SHORT_LINK, "")
    .replace(LINK, (_, address: string) => address.replace(LAST_SLASH, ""))
    .replace(WHITESPACE, " ");

  return cleanUntrustedField(plain);
}

/** The profiles a person names in their own bio. */
export function profilesInBio(text: string | null | undefined): PersonProfile[] {
  return ((text ?? "").match(PROFILE_ADDRESS) ?? []).flatMap(
    (address) => personProfileAt(address) ?? [],
  );
}

export async function resolvedBio(
  text: string | null | undefined,
  resolve: ResolveLink,
): Promise<string | null> {
  const bio = text ?? "";
  const links = [...new Set(bio.match(SHORT_LINK))];
  const targets = new Map(
    await Promise.all(links.map(async (link) => [link, await resolve(link)] as const)),
  );

  return plainBio(bio.replace(SHORT_LINK, (link) => targets.get(link) ?? ""));
}

export function shortLinkResolver(timeoutMs: number): ResolveLink {
  return async (shortLink) => {
    try {
      const target = await firstRedirectOf(shortLink.replace(SCHEME, "https://"), timeoutMs);
      return parseWebUrl(target ?? "")?.href ?? null;
    } catch (err) {
      reportError(err, { extra: { phase: "bio_link" } });
      return null;
    }
  };
}
