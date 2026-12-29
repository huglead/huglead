import type { SignalKind } from "@huglead/db";
import { isOnDomain } from "@huglead/shared/utils";
import * as z from "zod";
import { parseWebUrl } from "../web-url.js";
import type { NewSignal } from "./adapter.js";
import { matchesPhrase } from "./phrase-match.js";

export interface WebPage<PostedAt> {
  url: string;
  text: string;
  postedAt: PostedAt;
}

type WebSignal<PostedAt> = Omit<NewSignal, "postedAt"> & Pick<WebPage<PostedAt>, "postedAt">;

export const EXCLUDED_DOMAINS = ["reddit.com", "x.com", "twitter.com", "linkedin.com"];

export const VendorDateSchema = z.string().pipe(z.coerce.date());

function isExcluded({ hostname }: URL): boolean {
  return EXCLUDED_DOMAINS.some((domain) => isOnDomain(hostname, domain));
}

export function toSignal<PostedAt>(
  { postedAt, text, url }: WebPage<PostedAt>,
  kind: SignalKind,
  phrase: string,
): WebSignal<PostedAt> | null {
  const page = parseWebUrl(url);

  if (page === null || isExcluded(page) || !matchesPhrase(phrase, text)) {
    return null;
  }

  page.hash = "";

  return {
    externalId: page.href,
    kind,
    url,
    authorName: null,
    authorHandle: null,
    authorProfileUrl: null,
    authorHeadline: null,
    companyName: null,
    companyDomain: null,
    text,
    parentUrl: null,
    postedAt,
  };
}
