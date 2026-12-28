import { siteOf } from "./company-identity.js";
import {
  isPage,
  isTelling,
  linkedSitesIn,
  type OwnName,
  ownNamesIn,
  ownSitesIn,
  siteHostOf,
} from "./own-claims.js";
import { isMakerOf, siteNameOf } from "./proof.js";

// Whether an X account and a Reddit user with the same username are one person. Only a site or product that
// both call their own counts. A picture, a name, a place, a language, a topic or an employer never does.

export interface Published {
  names: OwnName[];
  sites: string[];
}

interface RedditTexts {
  bios: readonly string[];
  posts: readonly string[];
  username: string;
}

interface XTexts {
  bio: string | null;
  website: string | null;
}

export interface Proof {
  isSite: boolean;
  through: string;
}

const APP_SUBDOMAIN = /^(?:app|beta|blog|docs|get|go|join|try|use|web)\./;

export function publishedBy({ bios, posts, username }: RedditTexts): Published {
  const linked = bios.flatMap((bio) => linkedSitesIn(bio, username));
  const claimed = posts.flatMap((post) => ownSitesIn(post, username));

  return {
    names: [...bios, ...posts].flatMap(ownNamesIn),
    sites: [...new Set([...linked, ...claimed])],
  };
}

export function sitesOfAccount({ bio, website }: XTexts, username: string): string[] {
  return [website, bio].flatMap((text) => linkedSitesIn(text ?? "", username));
}

function addressOf(published: string): string {
  const domain = siteHostOf(published);
  const site = siteOf(domain);
  return domain.replace(APP_SUBDOMAIN, "") === site ? site : domain;
}

// Two pages of one site may belong to two people. A page and the whole site are the same address.
function isSameSite(left: string, right: string): boolean {
  return isPage(left) && isPage(right) ? left === right : addressOf(left) === addressOf(right);
}

function nameOf(site: string): string | null {
  const name = isPage(site) ? null : siteNameOf(addressOf(site));
  return name !== null && isTelling(name) ? name : null;
}

function isTheirProduct(bio: string | null, name: string | null): boolean {
  return name !== null && isMakerOf(bio, [name]);
}

export function proofOf(
  { names, sites }: Published,
  account: XTexts,
  username: string,
): Proof | null {
  const theirs = sitesOfAccount(account, username);
  const shared = sites.find(
    (site) =>
      theirs.some((other) => isSameSite(other, site)) || isTheirProduct(account.bio, nameOf(site)),
  );
  const named =
    shared ??
    theirs.find((site) => {
      const label = nameOf(site);
      const isOwn =
        linkedSitesIn(account.website ?? "", username).includes(site) ||
        isTheirProduct(account.bio, label);

      return isOwn && names.some(({ name }) => name === label);
    });

  if (named !== undefined) {
    return { isSite: true, through: named };
  }

  const product = names.find(({ name }) => isTheirProduct(account.bio, name));
  return product === undefined ? null : { isSite: false, through: product.text };
}
