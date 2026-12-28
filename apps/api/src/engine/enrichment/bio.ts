import {
  isProfileHost,
  personProfileAt,
  publicHostName,
  type PersonProfile,
} from "@huglead/shared/utils";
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

const SITE_LINK =
  /(?<![\p{L}\p{N}_.@/-])(?:https?:\/\/)?(?:[\p{L}\p{N}-]+\.)+[\p{Ll}\p{Lo}]{2,}(?![\p{L}\p{N}_@-])(?:[/?]\S*)?/gu;
const FILE_NAME = /\.[jt]sx?$/;
const LINK_WORDS = /[^a-z\d]+/;

// Pages that many people share, so their home page says nothing about the one who links them.
const LINK_SERVICES: ReadonlySet<string> = new Set([
  "beacons.ai",
  "bento.me",
  "bit.ly",
  "cal.com",
  "calendly.com",
  "discord.gg",
  "lnkd.in",
  "t.co",
  "t.me",
  "tinyurl.com",
]);

const REFERRAL_MARKS: ReadonlySet<string> = new Set([
  "aff",
  "affiliate",
  "affiliates",
  "coupon",
  "fpr",
  "invite",
  "partner",
  "partners",
  "promo",
  "ref",
  "refer",
  "referral",
  "referrals",
  "referrer",
  "refid",
  "via",
]);

export type ResolveLink = (shortLink: string) => Promise<string | null>;

export function plainBio(text: string | null | undefined): string | null {
  const plain = (text ?? "")
    .replace(SHORT_LINK, "")
    .replace(LINK, (_, address: string) => address.replace(LAST_SLASH, ""))
    .replace(WHITESPACE, " ");

  return cleanUntrustedField(plain);
}

export function profilesInBio(text: string | null | undefined): PersonProfile[] {
  return ((text ?? "").match(PROFILE_ADDRESS) ?? []).flatMap(
    (address) => personProfileAt(address) ?? [],
  );
}

function hasReferralMark({ pathname, searchParams }: URL): boolean {
  return [pathname, ...searchParams.keys()]
    .flatMap((part) => part.toLowerCase().split(LINK_WORDS))
    .some((word) => REFERRAL_MARKS.has(word));
}

function usableSiteAt(link: string): string | null {
  const url = parseWebUrl(link.replace(SCHEME, "https://"));
  const host = url === null ? null : publicHostName(url.hostname);
  const isUsable =
    url !== null &&
    host !== null &&
    !isProfileHost(host) &&
    !LINK_SERVICES.has(host) &&
    !FILE_NAME.test(host) &&
    !hasReferralMark(url);

  return isUsable ? host : null;
}

export function siteInBio(text: string | null | undefined): string | null {
  const [site = null] = ((text ?? "").match(SITE_LINK) ?? []).flatMap(
    (link) => usableSiteAt(link) ?? [],
  );

  return site;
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
