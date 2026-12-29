import { DOCS_URL, launchStage, routes } from "@huglead/shared/constants";
import { cn } from "@huglead/ui";

export interface SiteNavLink {
  href: string;
  label: string;
  rel?: "noopener";
  target?: "_blank";
}

const takesPayment = launchStage === "paid";

const CHANGELOG_LINK: SiteNavLink = { href: routes.changelog, label: "Changelog" };

const DOCS_LINK: SiteNavLink = {
  href: DOCS_URL,
  label: "Docs",
  rel: "noopener",
  target: "_blank",
};

const PRICING_LINKS: ReadonlyArray<SiteNavLink> = takesPayment
  ? [{ href: routes.pricing, label: "Pricing" }]
  : [];

export const SITE_PRIMARY_LINKS: ReadonlyArray<SiteNavLink> = [
  ...PRICING_LINKS,
  { href: routes.connect, label: "Connect" },
  DOCS_LINK,
  CHANGELOG_LINK,
];

export const SITE_LEGAL_LINKS: ReadonlyArray<SiteNavLink> = [
  { href: routes.privacy, label: "Privacy" },
  { href: routes.terms, label: "Terms" },
  ...(takesPayment ? [{ href: routes.refunds, label: "Refunds" }] : []),
];

export const SITE_FOOTER_LINKS: ReadonlyArray<SiteNavLink> = [
  ...PRICING_LINKS,
  ...SITE_LEGAL_LINKS,
  DOCS_LINK,
  CHANGELOG_LINK,
];

export const SITE_MAIN_ID = "main";

export const SPOKEN_BRAND = launchStage === "beta" ? "Huglead, beta" : "Huglead";

export const HOME_LINK_LABEL = `${SPOKEN_BRAND} home`;

export const siteLinkFocusClassName = cn(
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
);

export const sceneLogoClassName = cn("scene-halo flex items-center text-scene-top scene-halo-top");

export const sceneLogoLinkClassName = cn(
  sceneLogoClassName,
  "rounded-chip",
  siteLinkFocusClassName,
  "focus-visible:outline-current",
);
