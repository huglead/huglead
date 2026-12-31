import type { CompanyBrand } from "@huglead/db";
import {
  type Brand,
  type BrandLogos,
  companyPageUrl,
  lightLogosOf,
  xHandleOf,
} from "../profile/competitors.js";
import { countryOfField } from "../targeting/countries.js";
import { cleanUntrustedDescription, cleanUntrustedField } from "../untrusted-text.js";

type BrandDetails = Pick<Brand, "address" | "description" | "employees" | "industries" | "socials">;

const LOGO_TRIES = 3;

export function logoUrlsOf(brand: BrandLogos): string[] {
  const urls = lightLogosOf(brand).map(({ url }) => url);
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
    description: cleanUntrustedDescription(description),
    industry: cleanUntrustedField(industries[0]?.industry),
    linkedinUrl: companyPageUrl(socials?.linkedin),
    location: locationOf(address),
    size: sizeOf(employees),
    xUrl: handle === null ? null : `https://x.com/${handle}`,
  };
}
