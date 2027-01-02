import type { OwnAccountName, OwnAccounts } from "@huglead/storage-values";
import * as z from "zod";
import { mailboxHosts, profileHosts } from "../constants/host.constant.js";
import { hostWithoutWww, isOnDomain } from "./host-name.util.js";
import { parseUrl } from "./parse-url.util.js";
import { isPrivateIpv4 } from "./private-ipv4.util.js";

export const LINKEDIN_HOST = "linkedin.com";
const LINKEDIN_PATH = /^\/(company|in)\/([^/]+)/i;
const LINKEDIN_MEMBER_ID = /^AC[ow]AA/;
const WEB_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);
const NATIONAL_MAILBOX_HOST =
  /(?:^|\.)(?:aol|fastmail|gmx|hotmail|icloud|live|outlook|protonmail|yahoo|yandex|zohomail)\.(?:(?:co|com|ne)\.)?[a-z]{2}$/;
const X_HOSTS: ReadonlySet<string> = new Set(["x.com", "twitter.com", "mobile.twitter.com"]);
const X_HANDLE = /^\w{1,15}$/;
const PRIVATE_HOST_END = /\.(?:internal|local)$/;
const IPV4_END = /\.\d+$/;
const PUBLIC_HOST_END = /\.(?!(?:internal|local|localhost)$)(?:[a-z]{2,}|xn--[a-z\d-]+)$/;
export const xOwnPages: ReadonlySet<string> = new Set([
  "compose",
  "explore",
  "hashtag",
  "home",
  "i",
  "intent",
  "login",
  "messages",
  "notifications",
  "privacy",
  "search",
  "settings",
  "share",
  "signup",
  "tos",
]);

type LinkedinPage = "company" | "in";

export type CompanyAddress =
  | { domain: string; type: "website" }
  | { linkedinUrl: string; type: "linkedin" }
  | { type: "unusable" };

function parseAddress(text: string): URL | null {
  const url = parseUrl(text.includes("://") ? text : `https://${text}`);
  return url !== null && WEB_PROTOCOLS.has(url.protocol) ? url : null;
}

export function canBePublicAddress(text: string): boolean {
  const url = parseAddress(text.trim());

  if (url === null || url.username !== "" || url.password !== "") {
    return false;
  }

  const host = url.hostname.replace(/\.+$/, "");
  const isPrivate = IPV4_END.test(host) ? isPrivateIpv4(host) : PRIVATE_HOST_END.test(host);

  return host.includes(".") && !isPrivate;
}

export function publicHostName(text: string): string | null {
  const host = hostWithoutWww({ hostname: text.trim().toLowerCase() });
  return z.regexes.hostname.test(host) && PUBLIC_HOST_END.test(host) ? host : null;
}

function linkedinUrl(text: string, page: LinkedinPage): string | null {
  const url = parseAddress(text.trim());

  if (url === null) {
    return null;
  }

  const [, kind, name] = LINKEDIN_PATH.exec(url.pathname) ?? [];

  if (
    !isOnDomain(hostWithoutWww(url), LINKEDIN_HOST) ||
    name === undefined ||
    kind?.toLowerCase() !== page
  ) {
    return null;
  }

  return `https://${LINKEDIN_HOST}/${page}/${LINKEDIN_MEMBER_ID.test(name) ? name : name.toLowerCase()}`;
}

export function linkedinCompanyUrl(text: string): string | null {
  return linkedinUrl(text, "company");
}

export function linkedinProfileUrl(text: string): string | null {
  return linkedinUrl(text, "in");
}

export function isProfileHost(host: string): boolean {
  return [...profileHosts].some((known) => isOnDomain(host, known));
}

export function isMailboxHost(host: string): boolean {
  return (
    NATIONAL_MAILBOX_HOST.test(host) || [...mailboxHosts].some((known) => isOnDomain(host, known))
  );
}

export function companyAddress(text: string): CompanyAddress | null {
  const pageUrl = linkedinCompanyUrl(text);

  if (pageUrl !== null) {
    return { linkedinUrl: pageUrl, type: "linkedin" };
  }

  const url = parseAddress(text.trim());
  const domain = url === null ? null : publicHostName(url.hostname);

  if (url === null || domain === null) {
    return text.includes("://") ? { type: "unusable" } : null;
  }

  const isProfile = url.pathname !== "/" && isProfileHost(domain);
  return isProfile || url.username !== "" ? { type: "unusable" } : { domain, type: "website" };
}

export function xHandle(text: string): string | null {
  const typed = text.trim().replace(/^@/, "");
  const url = X_HANDLE.test(typed) ? null : parseAddress(typed);
  const [, page = ""] =
    url !== null && X_HOSTS.has(hostWithoutWww(url)) ? url.pathname.split("/") : [];
  const handle = url === null ? typed : page.replace(/^@/, "");

  return X_HANDLE.test(handle) && !xOwnPages.has(handle.toLowerCase()) ? handle : null;
}

export type SocialAccounts = Pick<OwnAccounts, OwnAccountName>;

export function confirmedAccounts({ confirmed, ...accounts }: OwnAccounts): SocialAccounts {
  const kept = <T>(name: OwnAccountName, account: T): T | null =>
    confirmed.includes(name) ? account : null;

  return {
    companyLinkedinUrl: kept("companyLinkedinUrl", accounts.companyLinkedinUrl),
    companyXHandle: kept("companyXHandle", accounts.companyXHandle),
    personalLinkedinUrl: kept("personalLinkedinUrl", accounts.personalLinkedinUrl),
    personalXHandle: kept("personalXHandle", accounts.personalXHandle),
  };
}
