import { time } from "@huglead/shared/constants";
import { isMailboxHost, isOnDomain } from "@huglead/shared/utils";
import * as z from "zod";
import { type HtmlPage, parseHtml } from "../../lib/web/html-page.js";
import { fetchPublicPage, isSameSite, type PublicPage } from "../../lib/web/public-fetch.js";
import { containsPhrase } from "../fingerprint.js";
import { decodedUrl } from "../person.js";
import { parseWebUrl } from "../web-url.js";
import { siteOf } from "./company-identity.js";
import { plainTerms } from "./plain-terms.js";
import { siteNameOf } from "./proof.js";

export interface ReadSite {
  emails: string[];
  links: string[];
  shown: ReadonlySet<string>;
  texts: string[];
  title: string | null;
}

interface ParsedPage extends HtmlPage {
  url: URL;
}

const MAX_OTHER_PAGES = 3;
const PAGE_LIMITS = { maxBytes: 1024 * 1024, timeoutMs: time.TEN_SECONDS };
const SITE_TIMEOUT_MS = 20 * time.ONE_SECOND;
const MAILTO = /^mailto:/i;
const FIRST_SLASHES = /^\/+/;
const ADDRESS = /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const OTHER_PAGES = [
  "about",
  "contact",
  "team",
  "founder",
  "imprint",
  "impressum",
  "legal",
  "privacy",
];

const AddressSchema = z.email().max(254);

function hostOf(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1);
}

function addressIn(text: string): string[] {
  const { data: email, success } = AddressSchema.safeParse(text.trim().toLowerCase());
  return success && URL.canParse(`https://${hostOf(email)}`) ? [email] : [];
}

function emailsOn(domain: string, { hiddenAddresses, links, text }: HtmlPage): string[] {
  const site = siteNameOf(domain) === null ? domain : siteOf(domain);
  const isOnSite = (email: string) => isOnDomain(hostOf(email), site);
  const linked = links
    .filter((link) => MAILTO.test(link))
    .map((link) => decodedUrl(link.replace(MAILTO, "").replace(/\?.*$/s, "")));
  const written = [...hiddenAddresses, ...(text.match(ADDRESS) ?? [])];

  return [
    ...linked.flatMap(addressIn).filter((email) => isOnSite(email) || isMailboxHost(hostOf(email))),
    ...written.flatMap(addressIn).filter(isOnSite),
  ];
}

function webLinksOf({ links, url }: ParsedPage): string[] {
  return links.flatMap((link) => {
    const target = parseWebUrl(URL.parse(link, url)?.href ?? "");
    return target === null ? [] : [target.href];
  });
}

function otherPagesOf(home: ParsedPage): string[] {
  const pages = webLinksOf(home)
    .filter((link) => isSameSite(link, home.url.href))
    .map((link) => new URL(link).pathname.replace(FIRST_SLASHES, "/"))
    .filter((path) => path !== home.url.pathname);
  const wanted = OTHER_PAGES.flatMap(
    (name) => pages.find((path) => path.toLowerCase().includes(name)) ?? [],
  );

  return [...new Set(wanted)].slice(0, MAX_OTHER_PAGES).map((path) => new URL(path, home.url).href);
}

function toParsedPage({ html, url }: PublicPage): ParsedPage {
  return { ...parseHtml(html), url };
}

async function openPage(address: string, signal: AbortSignal): Promise<ParsedPage[]> {
  const answer = await fetchPublicPage(address, { ...PAGE_LIMITS, signal });
  return answer.ok ? [toParsedPage(answer.page)] : [];
}

function shownOn(pages: readonly ParsedPage[], phrases: readonly string[]): Set<string> {
  const texts = pages.map(({ text }) => plainTerms(text));

  return new Set(
    phrases.filter((phrase) => texts.some((terms) => containsPhrase(terms, plainTerms(phrase)))),
  );
}

export async function readSite(
  domain: string,
  phrases: readonly string[],
): Promise<ReadSite | null> {
  const signal = AbortSignal.timeout(SITE_TIMEOUT_MS);
  const [home] = await openPage(`https://${domain}/`, signal);

  if (home === undefined) {
    return null;
  }

  const others = await Promise.all(
    otherPagesOf(home).map(async (address) => openPage(address, signal)),
  );
  const pages = [home, ...others.flat()];

  return {
    emails: [...new Set(pages.flatMap((page) => emailsOn(domain, page)))],
    links: [...new Set(pages.flatMap(webLinksOf))],
    shown: shownOn(pages, phrases),
    texts: pages.map(({ text }) => text),
    title: home.title,
  };
}
