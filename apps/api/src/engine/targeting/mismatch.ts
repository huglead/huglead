import type { CampaignProduct, Company, Person } from "@huglead/db";
import { ANY_COMPANY_TYPE, companyTypesMeant, sizeRange } from "./company-facts.js";
import { countryOfField, countryOfPlace, isTargetedCountry } from "./countries.js";
import { type Employer, isRuledOut } from "./employer.js";
import { isExcluded } from "./exclusions.js";
import { ANY_INDUSTRY, industriesMeant } from "./industries.js";
import type { Targets } from "./targets.js";

type CompanyFacts = Pick<Company, "country" | "industry" | "location" | "size" | "type">;
type JudgingProduct = Pick<
  CampaignProduct,
  "competitors" | "exclusions" | "name" | "ownAccounts" | "url"
> &
  Targets;

export interface LookedUpFacts {
  company: CompanyFacts | undefined;
  person: Pick<Person, "location"> | null;
}

export interface JudgedFacts extends LookedUpFacts {
  account: Pick<Person, "headline" | "role"> | null;
  employer: Employer;
  isThrowaway: boolean;
  person: Pick<Person, "headline" | "location" | "role"> | null;
}

function countryOfCompany({ country, location }: CompanyFacts): string | null {
  const stated = countryOfField(country);
  const place = countryOfPlace(location);

  return stated === null || place === null || stated === place ? (stated ?? place) : null;
}

function isElsewhere({ company, person }: LookedUpFacts, { targetLocations }: Targets): boolean {
  const countries = [
    countryOfPlace(person?.location ?? null),
    company === undefined ? null : countryOfCompany(company),
  ].filter((country) => country !== null);

  return (
    targetLocations.length > 0 &&
    countries.length > 0 &&
    !countries.some((country) => isTargetedCountry(country, targetLocations))
  );
}

function isOutside<T extends string>(
  meant: Iterable<T>,
  chosen: readonly string[],
  any: T,
): boolean {
  const meanings = [...meant];

  return (
    chosen.length > 0 &&
    meanings.length > 0 &&
    ![...meanings, any].some((meaning) => chosen.includes(meaning))
  );
}

function isOtherSize({ size }: CompanyFacts, { targetCompanySizes }: Targets): boolean {
  const range = sizeRange(size);
  const bands = targetCompanySizes.flatMap((band) => sizeRange(band) ?? []);

  return (
    range !== null &&
    bands.length > 0 &&
    !bands.some(({ max, min }) => range.min <= max && range.max >= min)
  );
}

export function isLeftOut(
  facts: Omit<JudgedFacts, "company">,
  product: Omit<JudgingProduct, keyof Targets>,
): boolean {
  return (
    facts.isThrowaway ||
    isRuledOut(facts.employer, product) ||
    isExcluded(facts, product.exclusions)
  );
}

export function isFitting(facts: JudgedFacts, product: JudgingProduct): boolean {
  return !isLeftOut(facts, product) && !isMismatch(facts, product);
}

export function isMismatch(facts: LookedUpFacts, targets: Targets): boolean {
  const { company } = facts;

  return (
    isElsewhere(facts, targets) ||
    (company !== undefined &&
      (isOutside(industriesMeant(company.industry), targets.targetIndustries, ANY_INDUSTRY) ||
        isOutside(companyTypesMeant(company.type), targets.targetCompanyTypes, ANY_COMPANY_TYPE) ||
        isOtherSize(company, targets)))
  );
}
