import type { CompanyBrand } from "@huglead/db";
import { type Brand, type BrandImage, companyPageUrl, xHandleOf } from "../profile/competitors.js";
import { countryOfField } from "../targeting/countries.js";
import { cleanUntrustedField } from "../untrusted-text.js";
import { parseWebUrl } from "../web-url.js";

type BrandLogos = Pick<Brand, "favicon" | "icon" | "logo" | "logos">;
type BrandDetails = Pick<Brand, "address" | "description" | "employees" | "industries" | "socials">;

const LOGO_TRIES = 3;
const MIN_SIDE_PX = 32;
const MAX_WIDTH_PER_HEIGHT = 1.5;

function isStorable({ height, url, width }: BrandImage): boolean {
  const path = parseWebUrl(url)?.pathname.toLowerCase() ?? ".svg";
  return (
    Math.min(height ?? MIN_SIDE_PX, width ?? MIN_SIDE_PX) >= MIN_SIDE_PX && !path.endsWith(".svg")
  );
}

/** A wide wordmark can't be read at the size of an icon. */
function isCompact({ height, width }: BrandImage): boolean {
  return height !== null && width !== null && width <= height * MAX_WIDTH_PER_HEIGHT;
}

/** The logo is shown small and on white, so icons come first and none is made for a dark page. */
export function logoUrlsOf({ favicon, icon, logo, logos }: BrandLogos): string[] {
  const { icon: icons = [], logo: wordmarks = [] } = Object.groupBy(
    logos.filter(({ mode }) => mode !== "dark"),
    ({ type }) => type,
  );
  const candidates = [
    icon?.light,
    ...icons,
    favicon,
    ...[logo?.light, ...wordmarks].filter((image) => image != null && isCompact(image)),
  ];
  const urls = candidates.flatMap((image) => (image != null && isStorable(image) ? image.url : []));

  return [...new Set(urls)].slice(0, LOGO_TRIES);
}

function sizeOf(employees: BrandDetails["employees"]): string | null {
  const { count, max, min } = employees ?? { count: null, max: null, min: null };

  if (min !== null) {
    return max === null ? `${String(min)}+` : `${String(min)}-${String(max)}`;
  }

  return count === null ? null : String(count);
}

function locationOf(address: BrandDetails["address"]): string | null {
  const places = [address?.city, address?.region, address?.country].map(cleanUntrustedField);
  return [...new Set(places.filter((place) => place !== null))].join(", ") || null;
}

export function brandFactsOf({
  address,
  description,
  employees,
  industries,
  socials,
}: BrandDetails): CompanyBrand {
  const handle = xHandleOf(socials?.x);
  const country = cleanUntrustedField(address?.country);

  return {
    country: countryOfField(address?.country_code ?? null) ?? countryOfField(country) ?? country,
    description: cleanUntrustedField(description),
    industry: cleanUntrustedField(industries[0]?.industry),
    linkedinUrl: companyPageUrl(socials?.linkedin),
    location: locationOf(address),
    size: sizeOf(employees),
    xUrl: handle === null ? null : `https://x.com/${handle}`,
  };
}
