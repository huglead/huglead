import { limits, routes } from "@huglead/shared/constants";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { restartInStage, type Stage } from "../support/launch-stage";

vi.mock("../../src/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_API_URL: "https://api.huglead.test",
    NEXT_PUBLIC_APP_URL: "https://huglead.test",
    NEXT_PUBLIC_CDN_URL: "https://cdn.huglead.test",
  },
}));

vi.mock("../../src/components/consent/CookieSettingsLink", () => ({
  CookieSettingsLink: () => null,
}));

vi.mock("../../src/components/landing/landing-font", () => ({
  geistLight: { variable: "geist-light" },
}));

vi.mock("../../src/lib/github-stars", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/github-stars")>()),
  loadStarCount: () => Promise.resolve(null),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ prefetch: vi.fn() }),
}));

const PAYMENT_WORDS = /\$\d|refund|payment|pricing|paddle|per month/iu;
const PAID_PATHS = [routes.pricing, routes.refunds];
const FIRST_LOAD_MS = 60_000;
const DOCS = "https://docs.huglead.com";
const CONTEXT_DEV = "https://context.dev";
const FREE_NOTE = "Free during beta";
const LICENSE_EMAIL = "mailto:hello@huglead.com?subject=Huglead%20license";

function htmlOf(page: ReactElement): string {
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client: new QueryClient() }, page),
  );
}

function textOf(html: string): string {
  return html.replaceAll(/<[^>]+>/gu, " ");
}

function linksIn(html: string): string[] {
  return [...html.matchAll(/ href="([^"]+)"/gu)].map(([, href = ""]) => href);
}

function newTabLinksIn(html: string): Map<string, string> {
  const links = [...html.matchAll(/<a [^>]*>/gu)].map(([tag]) => tag);

  return new Map(
    links
      .filter((tag) => tag.includes(' target="_blank"'))
      .map((tag) => [linksIn(tag)[0] ?? "", / rel="([^"]+)"/u.exec(tag)?.[1] ?? ""]),
  );
}

async function homepageAt(stage: Stage): Promise<string> {
  restartInStage(stage);
  const { default: HomePage } = await import("../../src/app/(public)/page");

  return htmlOf(await HomePage());
}

async function oldHomepageAt(stage: Stage): Promise<string> {
  restartInStage(stage);
  const { default: HomeOldPage } = await import("../../src/app/(public)/home-old/page");

  return htmlOf(await HomeOldPage());
}

async function siteBarsAt(stage: Stage): Promise<Record<string, string>> {
  restartInStage(stage);
  const { LandingFooter } = await import("../../src/components/landing/LandingFooter");
  const { LandingHeader } = await import("../../src/components/landing/LandingHeader");
  const { SiteFooter } = await import("../../src/components/layouts/SiteFooter");
  const { SiteHeader } = await import("../../src/components/layouts/SiteHeader");

  return {
    landingFooter: htmlOf(createElement(LandingFooter)),
    landingHeader: htmlOf(createElement(LandingHeader, { stars: null })),
    siteFooter: htmlOf(createElement(SiteFooter)),
    siteHeader: htmlOf(createElement(SiteHeader, { actions: null, menuActions: null })),
  };
}

async function siteLinksAt(stage: Stage): Promise<string[]> {
  const bars = await siteBarsAt(stage);
  const { default: sitemap } = await import("../../src/app/sitemap");

  return [
    ...Object.values(bars).flatMap(linksIn),
    ...sitemap().map(({ url }) => new URL(url).pathname),
  ];
}

async function redirectsAt(stage: Stage) {
  restartInStage(stage);
  const { default: nextConfig } = await import("../../next.config");

  return nextConfig.redirects?.();
}

async function legalTextsAt(stage: Stage): Promise<Record<"privacy" | "terms", string>> {
  restartInStage(stage);
  const { PRIVACY_CONTENT } = await import("../../src/content/legal/privacy");
  const { TERMS_CONTENT, TERMS_PAGE_DESCRIPTION } = await import("../../src/content/legal/terms");

  return { privacy: PRIVACY_CONTENT, terms: `${TERMS_PAGE_DESCRIPTION}\n${TERMS_CONTENT}` };
}

beforeAll(async () => {
  await homepageAt("beta");
  await oldHomepageAt("beta");
}, FIRST_LOAD_MS);

describe("the homepage", () => {
  it("offers the free beta and hosting it yourself, without a word about paying", async () => {
    const html = await homepageAt("beta");
    const text = textOf(html);

    expect(text).toContain(`first ${limits.MAX_BETA_LEADS_PER_ACCOUNT} people checked`);
    expect(text).toContain("public launch is coming soon");
    expect(text).toContain(FREE_NOTE);
    expect(text).toContain(`after ${limits.MAX_BETA_LEADS_PER_ACCOUNT} people are checked?`);
    expect(text).not.toMatch(PAYMENT_WORDS);
    expect(linksIn(html)).toContain("https://github.com/huglead/huglead");
    expect(linksIn(html)).not.toContain(LICENSE_EMAIL);
  });

  it("is the one kept at /home-old once Huglead takes payments", async () => {
    const html = await homepageAt("paid");

    expect(textOf(html)).toMatch(/\$99/u);
    expect(textOf(html)).not.toContain(FREE_NOTE);
    expect(linksIn(html)).toContain(routes.refunds);
    expect(linksIn(html)).not.toContain(LICENSE_EMAIL);
    expect(html).toBe(await oldHomepageAt("paid"));
  });
});

describe("the homepage kept at /home-old", () => {
  it("shows the price during the beta and stays out of search engines", async () => {
    const text = textOf(await oldHomepageAt("beta"));
    const { metadata } = await import("../../src/app/(public)/home-old/page");

    expect(text).toMatch(/\$99/u);
    expect(text).not.toMatch(/free beta/iu);
    expect(text).not.toContain(FREE_NOTE);
    expect(metadata.robots).toEqual({ follow: false, index: false });
  });
});

describe("the ways to the public pages", () => {
  it.each(["beta", "paid"] as const)("never lead to /home-old in the %s stage", async (stage) => {
    const links = [...(await siteLinksAt(stage)), ...linksIn(await homepageAt(stage))];

    expect(links).toContain(routes.changelog);
    expect(links).not.toContain(routes.homeOld);
  });

  it.each(["beta", "paid"] as const)(
    "lead from every header and footer to the docs in a new tab in the %s stage",
    async (stage) => {
      const bars = Object.entries(await siteBarsAt(stage));
      const docsLinks = bars.map(([bar, html]) => [bar, newTabLinksIn(html).get(DOCS)]);

      expect(Object.fromEntries(docsLinks)).toEqual({
        landingFooter: "noopener",
        landingHeader: "noopener",
        siteFooter: "noopener",
        siteHeader: "noopener",
      });
    },
  );

  it("credit Context.dev in the landing footer, in a new tab", async () => {
    const { landingFooter = "" } = await siteBarsAt("beta");

    expect(newTabLinksIn(landingFooter).get(CONTEXT_DEV)).toBe("noopener");
  });

  it("leave out the pricing and refund pages during the beta, which lead elsewhere", async () => {
    const links = await siteLinksAt("beta");

    expect(links).toEqual(expect.arrayContaining([routes.privacy, routes.terms]));
    expect(links.filter((link) => PAID_PATHS.some((path) => path === link))).toEqual([]);
    await expect(redirectsAt("beta")).resolves.toEqual([
      { destination: "/", permanent: false, source: "/pricing" },
      { destination: "/terms", permanent: false, source: "/refunds" },
    ]);
  });

  it("have both pages back once Huglead takes payments", async () => {
    const links = await siteLinksAt("paid");

    expect(links).toEqual(expect.arrayContaining(PAID_PATHS));
    await expect(redirectsAt("paid")).resolves.toEqual([]);
  });
});

describe("the legal texts", () => {
  it("describe the free beta with its limit, and don't name Paddle", async () => {
    const { privacy, terms } = await legalTextsAt("beta");

    expect(terms).toContain(`up to ${limits.MAX_BETA_LEADS_PER_ACCOUNT} people checked`);
    expect(terms).not.toMatch(/\$\d|paddle|cancel|\/refunds/iu);
    expect(privacy).toContain("we count the people Huglead has checked for your account");
    expect(privacy).not.toMatch(/paddle|payment|billing|before you pay/iu);
  });

  it("describe the plan and who takes the payment once Huglead charges for it", async () => {
    const { privacy, terms } = await legalTextsAt("paid");

    expect(terms).toMatch(/\$99 a month/u);
    expect(terms).toContain("merchant of record");
    expect(terms).not.toMatch(/beta/iu);
    expect(privacy).toMatch(/\*\*Paddle:\*\* payments/u);
    expect(privacy).not.toMatch(/beta/iu);
  });

  it.each(["beta", "paid"] as const)(
    "say who publishes the posts and who answers for them, and count their sections in the %s stage",
    async (stage) => {
      const { privacy, terms } = await legalTextsAt(stage);
      const numbers = [...terms.matchAll(/^## (\d+)\./gmu)].map(([, number]) => Number(number));

      expect(numbers).toEqual(numbers.map((_, index) => index + 1));
      expect(terms).toMatch(/^## 3\. Your posts$/mu);
      expect(terms).toContain("through AdaptlyPost");
      expect(terms).toContain("You are responsible for what you publish.");
      expect(privacy).toMatch(/\*\*AdaptlyPost:\*\* connecting your social accounts/u);
      expect(privacy).toContain("we never see your password");
    },
  );
});
